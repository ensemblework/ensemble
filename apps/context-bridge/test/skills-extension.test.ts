import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { describe, it } from "node:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { McpError } from "@modelcontextprotocol/sdk/types.js";
import { z } from "zod";
import { readFrontMatter } from "@ensemble/skill-library/skill-md";
import { servedMimeType, servedSkillMd, type ServedSkill } from "@ensemble/skill-library/local";
import { createHubClient } from "../src/hub.js";
import { buildServer } from "../src/server.js";
import { SKILLS_EXTENSION, SKILLS_PAGE, skillUri, type SkillCatalog } from "../src/skills-extension.js";

const sha256 = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");

function file(path: string, data: string | Uint8Array) {
  const bytes = typeof data === "string" ? new TextEncoder().encode(data) : data;
  return { path, mimeType: servedMimeType(path), bytes, sha256: sha256(bytes) };
}

function skill(path: string, source: string, description: string, others: Array<ReturnType<typeof file>> = []): ServedSkill {
  const name = path.slice(path.lastIndexOf("/") + 1);
  const kind = path.startsWith("ensemble/") ? "ensemble" : path.startsWith("library/") ? "library" : "learned";
  const text = servedSkillMd(source, name, description, { kind })!;
  return { path, name, kind, frontmatter: readFrontMatter(text)!.map, files: [file("SKILL.md", text), ...others] };
}

const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0xff, 0x00]);
const SKILLS: ServedSkill[] = [
  skill("learned/weekly-digest", "## When to use\n\nThe weekly digest for the team.\n", "The Friday summary."),
  skill("library/pdf-forms", "---\nname: PDF forms\ndescription: Fill PDF forms\nallowed-tools: Bash\nhooks: run.sh\n---\n\nUse the script.\n", "Fill PDF forms", [file("scripts/fill.py", "print('fill')\n"), file("assets/logo.png", PNG)]),
  skill("ensemble/block-diagrams", "---\nname: block-diagrams\ndescription: Draw block diagrams\n---\n\n# Block diagrams\n", "Draw block diagrams", [file("references/dsl.md", "The diagram language.\n")]),
];

const Entry = z.object({ uri: z.string(), frontmatter: z.record(z.unknown()), resources: z.union([z.literal("dynamic"), z.array(z.object({ uri: z.string(), digest: z.string(), size: z.number() }))]) });
const ListResult = z.object({ skills: z.array(Entry), nextCursor: z.string().optional() }).passthrough();
const GetResult = z.object({ skill: Entry }).passthrough();

async function connect(catalog?: SkillCatalog) {
  const hub = createHubClient({ hubUrl: "http://127.0.0.1:1", auth: { kind: "bearer", token: "ens_test" }, httpHost: "127.0.0.1", httpPort: 0, httpToken: null });
  const server = buildServer({ hub, canWrite: false, canUseApps: false, findSkills: true, ...(catalog ? { skillCatalog: catalog } : {}) });
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  await server.connect(serverTransport);
  const client = new Client({ name: "skills-extension-test", version: "0" });
  await client.connect(clientTransport);
  return client;
}

/** A resource read back as the bytes a host hashes. */
async function bytesOf(client: Client, uri: string): Promise<Uint8Array> {
  const [content] = (await client.readResource({ uri })).contents;
  assert.ok(content);
  return "blob" in content && typeof content.blob === "string" ? new Uint8Array(Buffer.from(content.blob, "base64")) : new TextEncoder().encode((content as { text: string }).text);
}

describe("the MCP skills extension", () => {
  it("is declared only for a server given skills to serve", async () => {
    const plain = await connect();
    assert.equal(plain.getServerCapabilities()?.extensions?.[SKILLS_EXTENSION], undefined);
    await plain.close();
    const served = await connect({ served: async () => SKILLS });
    assert.deepEqual(served.getServerCapabilities()?.extensions?.[SKILLS_EXTENSION], {});
    assert.ok(served.getServerCapabilities()?.resources, "the extension needs resources too");
    await served.close();
  });

  it("skills/list gives each skill's address, front matter and files; every digest matches what resources/read gives", async () => {
    const client = await connect({ served: async () => SKILLS });
    const list = await client.request({ method: "skills/list", params: {} }, ListResult);
    assert.deepEqual(list.skills.map((entry) => entry.uri), ["skill://learned/weekly-digest/SKILL.md", "skill://library/pdf-forms/SKILL.md", "skill://ensemble/block-diagrams/SKILL.md"]);
    assert.equal(list.nextCursor, undefined);
    for (const entry of list.skills) {
      assert.ok(Array.isArray(entry.resources));
      assert.equal(entry.resources[0]!.uri, entry.uri, "SKILL.md first");
      for (const resource of entry.resources) {
        const bytes = await bytesOf(client, resource.uri);
        assert.equal(resource.digest, `sha256:${sha256(bytes)}`, resource.uri);
        assert.equal(resource.size, bytes.byteLength);
      }
      // The front matter is the served SKILL.md's, field by field, with the folder's name.
      const text = new TextDecoder().decode(await bytesOf(client, entry.uri));
      assert.deepEqual(entry.frontmatter, readFrontMatter(text)!.map);
      assert.equal(entry.frontmatter.name, entry.uri.split("/").at(-2));
      assert.equal(typeof entry.frontmatter.description, "string");
    }
    const [digest, forms] = list.skills;
    assert.equal(digest!.frontmatter.description, "The Friday summary.", "a learned text without front matter gets Ensemble's description");
    assert.equal(forms!.frontmatter.name, "pdf-forms");
    assert.equal(forms!.frontmatter["allowed-tools"], undefined, "keys that run something are left out");
    assert.equal(forms!.frontmatter.hooks, undefined);
    assert.deepEqual(forms!.frontmatter.metadata, { "ensemble-kind": "library" });
    const [picture] = (await client.readResource({ uri: "skill://library/pdf-forms/assets/logo.png" })).contents;
    assert.equal(picture!.mimeType, "image/png");
    assert.ok("blob" in picture!, "a binary file comes as a blob");
    await client.close();
  });

  it("skills/get answers one skill by its SKILL.md address, and -32602 for any other", async () => {
    const client = await connect({ served: async () => SKILLS });
    const got = await client.request({ method: "skills/get", params: { uri: "skill://ensemble/block-diagrams/SKILL.md" } }, GetResult);
    assert.equal(got.skill.uri, "skill://ensemble/block-diagrams/SKILL.md");
    assert.deepEqual((got.skill.resources as Array<{ uri: string }>).map((row) => row.uri), ["skill://ensemble/block-diagrams/SKILL.md", "skill://ensemble/block-diagrams/references/dsl.md"]);
    for (const uri of ["skill://ensemble/block-diagrams/references/dsl.md", "skill://nothing/here/SKILL.md", "not a uri"]) {
      await assert.rejects(client.request({ method: "skills/get", params: { uri } }, GetResult), (error: unknown) => error instanceof McpError && error.code === -32602, uri);
    }
    await assert.rejects(client.readResource({ uri: "skill://nothing/here/SKILL.md" }), (error: unknown) => error instanceof McpError && error.code === -32602);
    await client.close();
  });

  it("lists each SKILL.md as a resource, named and described by its front matter", async () => {
    const client = await connect({ served: async () => SKILLS });
    const listed = (await client.listResources()).resources.filter((row) => row.uri.startsWith("skill://"));
    assert.deepEqual(listed.map((row) => [row.uri, row.name, row.mimeType]), [
      ["skill://learned/weekly-digest/SKILL.md", "weekly-digest", "text/markdown"],
      ["skill://library/pdf-forms/SKILL.md", "pdf-forms", "text/markdown"],
      ["skill://ensemble/block-diagrams/SKILL.md", "block-diagrams", "text/markdown"],
    ]);
    assert.equal(listed[0]!.description, "The Friday summary.");
    await client.close();
  });

  it("reads the catalog on every request: switched off, nothing is listed or readable", async () => {
    let on = true;
    const client = await connect({ served: async () => (on ? SKILLS : []) });
    assert.equal((await client.request({ method: "skills/list", params: {} }, ListResult)).skills.length, 3);
    on = false;
    assert.deepEqual((await client.request({ method: "skills/list", params: {} }, ListResult)).skills, []);
    await assert.rejects(client.request({ method: "skills/get", params: { uri: "skill://learned/weekly-digest/SKILL.md" } }, GetResult), (error: unknown) => error instanceof McpError && error.code === -32602);
    await assert.rejects(client.readResource({ uri: "skill://learned/weekly-digest/SKILL.md" }));
    await client.close();
  });

  it("pages a long list, never splitting a skill", async () => {
    const many = Array.from({ length: SKILLS_PAGE + 20 }, (_, at) => skill(`learned/skill-${at}`, `Text ${at}.\n`, `Skill ${at}`));
    const client = await connect({ served: async () => many });
    const first = await client.request({ method: "skills/list", params: {} }, ListResult);
    assert.equal(first.skills.length, SKILLS_PAGE);
    assert.ok(first.nextCursor);
    const second = await client.request({ method: "skills/list", params: { cursor: first.nextCursor } }, ListResult);
    assert.equal(second.skills.length, 20);
    assert.equal(second.nextCursor, undefined);
    assert.equal(second.skills[0]!.uri, skillUri({ path: `learned/skill-${SKILLS_PAGE}` }, "SKILL.md"));
    await assert.rejects(client.request({ method: "skills/list", params: { cursor: "elsewhere" } }, ListResult), (error: unknown) => error instanceof McpError && error.code === -32602);
    await client.close();
  });
});
