import { Extension } from "@tiptap/core";
import { Plugin, PluginKey, type Transaction } from "@tiptap/pm/state";
import { BLOCK_ID_ATTR, SPACE_ATTR, blockAttrChanges, isBlockId, spaceHeight } from "@ensemble/shared-types/page-blocks";

/**
 * Block ids and writing spaces (docs/stylus-drawing-build.md, D2). Every block that can sit at the
 * top of a page has a `blockId`, which ink anchors to; a paragraph may have a `space`, a writing
 * space's height in column widths. The editor gives a block an id as it is made (a split, a paste,
 * Enter at the end of a line), so a stroke beside a block typed a moment ago has an anchor at once.
 * The server keeps the same rules on every write (`normalizeBlocks` in shared-types), for older
 * editors and writers that do not know the attributes.
 */
export const BLOCK_TYPES = [
  "paragraph",
  "heading",
  "blockquote",
  "bulletList",
  "orderedList",
  "taskList",
  "codeBlock",
  "horizontalRule",
  "table",
  "pageLink",
  "image",
  "toggleBlock",
  "agentBlock",
  "ensembleReply",
  "blockMath",
] as const;

export const BLOCK_IDS_KEY = new PluginKey("blockIds");

/** Changes made here, as opposed to steps from the server or a document swapped in without saving. */
function typedHere(tr: Transaction): boolean {
  return tr.docChanged && !tr.getMeta("preventUpdate") && !tr.getMeta("collab$");
}

export const BlockIds = Extension.create({
  name: "blockIds",
  addGlobalAttributes() {
    return [
      {
        types: [...BLOCK_TYPES],
        attributes: {
          [BLOCK_ID_ATTR]: {
            default: null,
            // A split copies the id; the plugin below then decides which half keeps it.
            keepOnSplit: true,
            parseHTML: (element) => {
              const id = element.getAttribute("data-block-id");
              return isBlockId(id) ? id : null;
            },
            renderHTML: (attributes) => (isBlockId(attributes[BLOCK_ID_ATTR]) ? { "data-block-id": attributes[BLOCK_ID_ATTR] } : {}),
          },
        },
      },
      {
        types: ["paragraph"],
        attributes: {
          [SPACE_ATTR]: {
            default: null,
            keepOnSplit: false,
            parseHTML: (element) => spaceHeight(Number(element.getAttribute("data-space"))),
            renderHTML: (attributes) => {
              const space = spaceHeight(attributes[SPACE_ATTR]);
              return space === null ? {} : { "data-space": String(space) };
            },
          },
        },
      },
    ];
  },
  addProseMirrorPlugins() {
    return [
      new Plugin({
        key: BLOCK_IDS_KEY,
        // Only after a change typed here: steps from the server already follow the server's
        // rules, and two editors naming the same block differently would never agree.
        appendTransaction(transactions, _old, state) {
          if (!transactions.some(typedHere)) return null;
          const changes = blockAttrChanges(state.doc);
          if (!changes.length) return null;
          const tr = state.tr;
          for (const change of changes) tr.setNodeAttribute(change.pos, change.attr, change.value);
          return tr;
        },
      }),
    ];
  },
});
