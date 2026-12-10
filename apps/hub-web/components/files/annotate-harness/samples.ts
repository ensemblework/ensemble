import { strToU8, zipSync } from "fflate";

/**
 * Sample files for the annotation harness (development only), made in the browser so the harness needs no
 * account and no stored files: a PDF with text pages of two sizes, a PNG drawn on a canvas, and a two-slide
 * PowerPoint deck.
 */

const DOC_LINES = [
  "Statement of work",
  "1. Scope. The vendor designs and builds the onboarding flow described in Appendix A.",
  "2. Schedule. Work starts on the effective date and follows the milestones in Appendix B.",
  "3. Fees. Fees are billed monthly in arrears against accepted milestones.",
  "4. Acceptance. The client reviews each milestone within ten business days.",
  "5. Changes. Either party may request a change in writing; both must sign it.",
];

const escapePdf = (text: string) => text.replace(/[\\()]/g, (char) => `\\${char}`);

/** A text PDF: `pages` letter pages (612 × 792 pt), the last one landscape (792 × 612 pt), so page sizes differ. */
export function samplePdf(pages = 3): Uint8Array {
  const objects: string[] = [];
  const add = (body: string) => objects.push(body) + 1; // object numbers start after the catalog (1)
  const font = add("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>");
  const kids: number[] = [];
  const pagesId = 2 + pages * 2 + 1;
  for (let index = 0; index < pages; index += 1) {
    const landscape = index === pages - 1 && pages > 1;
    const [width, height] = landscape ? [792, 612] : [612, 792];
    const lines = DOC_LINES.map((line, i) => `BT /F1 ${i === 0 ? 20 : 11} Tf 64 ${height - 90 - i * 30} Td (${escapePdf(i === 0 ? `${line}, page ${index + 1}` : line)}) Tj ET`);
    lines.push(`BT /F1 10 Tf ${width / 2 - 20} 40 Td (Page ${index + 1}) Tj ET`);
    const stream = lines.join("\n");
    const content = add(`<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`);
    kids.push(add(`<< /Type /Page /Parent ${pagesId} 0 R /MediaBox [0 0 ${width} ${height}] /Resources << /Font << /F1 ${font} 0 R >> >> /Contents ${content} 0 R >>`));
  }
  const pagesObj = add(`<< /Type /Pages /Kids [${kids.map((id) => `${id} 0 R`).join(" ")}] /Count ${pages} >>`);
  if (pagesObj !== pagesId) throw new Error("sample PDF object numbering");
  const all = [`<< /Type /Catalog /Pages ${pagesId} 0 R >>`, ...objects];
  let out = "%PDF-1.4\n";
  const offsets: number[] = [];
  all.forEach((body, index) => {
    offsets.push(out.length);
    out += `${index + 1} 0 obj\n${body}\nendobj\n`;
  });
  const xref = out.length;
  out += `xref\n0 ${all.length + 1}\n0000000000 65535 f \n${offsets.map((offset) => `${String(offset).padStart(10, "0")} 00000 n \n`).join("")}`;
  out += `trailer\n<< /Size ${all.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return strToU8(out);
}

/** A PNG `width` pixels wide (3:2; 1200 by default, 4000 for a phone photo's size): a soft gradient, a grid, and a caption. */
export async function samplePng(width = 1200): Promise<Uint8Array> {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = Math.round((width * 2) / 3);
  const context = canvas.getContext("2d")!;
  context.scale(width / 1200, width / 1200);
  const gradient = context.createLinearGradient(0, 0, 1200, 800);
  gradient.addColorStop(0, "#dbe7f3");
  gradient.addColorStop(1, "#f4e6d6");
  context.fillStyle = gradient;
  context.fillRect(0, 0, 1200, 800);
  context.strokeStyle = "rgba(40, 60, 90, 0.18)";
  context.lineWidth = 2;
  for (let x = 100; x < 1200; x += 100) {
    context.beginPath();
    context.moveTo(x, 0);
    context.lineTo(x, 800);
    context.stroke();
  }
  for (let y = 100; y < 800; y += 100) {
    context.beginPath();
    context.moveTo(0, y);
    context.lineTo(1200, y);
    context.stroke();
  }
  context.fillStyle = "#24364d";
  context.font = "600 44px Helvetica, Arial, sans-serif";
  context.fillText("Site plan, level 2", 80, 120);
  context.font = "28px Helvetica, Arial, sans-serif";
  context.fillText("Meeting room A", 180, 360);
  context.fillText("Kitchen", 720, 560);
  const blob = await new Promise<Blob>((resolve, reject) => canvas.toBlob((value) => (value ? resolve(value) : reject(new Error("no PNG"))), "image/png"));
  return new Uint8Array(await blob.arrayBuffer());
}

const P =
  'xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"';
const REL = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const rels = (items: Array<[string, string, string]>) =>
  `<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${items
    .map(([id, type, target]) => `<Relationship Id="${id}" Type="${REL}/${type}" Target="${target}"/>`)
    .join("")}</Relationships>`;
const box = (id: number, name: string, x: number, y: number, cx: number, cy: number, text: string, size: number, color: string, fill?: string) =>
  `<p:sp><p:nvSpPr><p:cNvPr id="${id}" name="${name}"/><p:cNvSpPr/><p:nvPr/></p:nvSpPr><p:spPr><a:xfrm><a:off x="${x}" y="${y}"/><a:ext cx="${cx}" cy="${cy}"/></a:xfrm><a:prstGeom prst="rect"/>${
    fill ? `<a:solidFill><a:srgbClr val="${fill}"/></a:solidFill>` : "<a:noFill/>"
  }</p:spPr><p:txBody><a:bodyPr/><a:p><a:r><a:rPr sz="${size}"><a:solidFill><a:srgbClr val="${color}"/></a:solidFill></a:rPr><a:t>${text}</a:t></a:r></a:p></p:txBody></p:sp>`;
const THEME = `<?xml version="1.0"?><a:theme ${P} name="Office"><a:themeElements><a:clrScheme name="Office"><a:dk1><a:srgbClr val="000000"/></a:dk1><a:lt1><a:srgbClr val="FFFFFF"/></a:lt1><a:dk2><a:srgbClr val="1F2A44"/></a:dk2><a:lt2><a:srgbClr val="E7E6E6"/></a:lt2><a:accent1><a:srgbClr val="4472C4"/></a:accent1></a:clrScheme><a:fontScheme name="Office"><a:majorFont><a:latin typeface="Calibri Light"/></a:majorFont><a:minorFont><a:latin typeface="Calibri"/></a:minorFont></a:fontScheme></a:themeElements></a:theme>`;
const MASTER = `<?xml version="1.0"?><p:sldMaster ${P}><p:cSld><p:bg><p:bgPr><a:solidFill><a:srgbClr val="FFFFFF"/></a:solidFill></p:bgPr></p:bg><p:spTree/></p:cSld><p:clrMap bg1="lt1" tx1="dk1" bg2="lt2" tx2="dk2" accent1="accent1"/></p:sldMaster>`;
const LAYOUT = `<?xml version="1.0"?><p:sldLayout ${P}><p:cSld><p:spTree/></p:cSld></p:sldLayout>`;
const slide = (shapes: string) => `<?xml version="1.0"?><p:sld ${P}><p:cSld><p:spTree>${shapes}</p:spTree></p:cSld></p:sld>`;

/** A 16:9 deck (1280 × 720 slide units) with two slides of text. */
export function samplePptx(): Uint8Array {
  return zipSync({
    "[Content_Types].xml": strToU8('<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"/>'),
    "_rels/.rels": strToU8(rels([["rId1", "officeDocument", "ppt/presentation.xml"]])),
    "ppt/presentation.xml": strToU8(
      `<?xml version="1.0"?><p:presentation ${P}><p:sldMasterIdLst><p:sldMasterId id="2147483648" r:id="rId3"/></p:sldMasterIdLst><p:sldIdLst><p:sldId id="256" r:id="rId1"/><p:sldId id="257" r:id="rId2"/></p:sldIdLst><p:sldSz cx="12192000" cy="6858000"/></p:presentation>`,
    ),
    "ppt/_rels/presentation.xml.rels": strToU8(
      rels([
        ["rId1", "slide", "slides/slide1.xml"],
        ["rId2", "slide", "slides/slide2.xml"],
        ["rId3", "slideMaster", "slideMasters/slideMaster1.xml"],
      ]),
    ),
    "ppt/theme/theme1.xml": strToU8(THEME),
    "ppt/slideMasters/slideMaster1.xml": strToU8(MASTER),
    "ppt/slideMasters/_rels/slideMaster1.xml.rels": strToU8(rels([["rId1", "theme", "../theme/theme1.xml"]])),
    "ppt/slides/slide1.xml": strToU8(
      slide(
        box(2, "Title", 838200, 600000, 10515600, 1100000, "Quarterly review", 4400, "1F2A44") +
          box(3, "Body", 838200, 2000000, 10515600, 2600000, "Revenue up 12%. Churn down to 2.1%. Two launches shipped.", 2400, "333333") +
          box(4, "Band", 0, 6200000, 12192000, 658000, " ", 1200, "FFFFFF", "4472C4"),
      ),
    ),
    "ppt/slides/slide2.xml": strToU8(
      slide(
        box(2, "Title", 838200, 600000, 10515600, 1100000, "Next quarter", 4400, "1F2A44") +
          box(3, "Body", 838200, 2000000, 10515600, 2600000, "Hire two engineers. Ship the iPad app. Open the EU region.", 2400, "333333"),
      ),
    ),
    "ppt/slideLayouts/slideLayout1.xml": strToU8(LAYOUT),
    "ppt/slideLayouts/_rels/slideLayout1.xml.rels": strToU8(rels([["rId1", "slideMaster", "../slideMasters/slideMaster1.xml"]])),
    "ppt/slides/_rels/slide1.xml.rels": strToU8(rels([["rId1", "slideLayout", "../slideLayouts/slideLayout1.xml"]])),
    "ppt/slides/_rels/slide2.xml.rels": strToU8(rels([["rId1", "slideLayout", "../slideLayouts/slideLayout1.xml"]])),
  });
}
