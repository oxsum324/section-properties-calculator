// Standalone OOXML writer for the guild's fixed A4 tables. No network or external template.
const encode = text => new TextEncoder().encode(text);
const esc = text => text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
const twips = pt => Math.round(pt * 20);
const emu = pt => Math.round(pt * 12700);
const rel = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const xml = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';
const relationships = body => xml + `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${body}</Relationships>`;
const relationship = (id, kind, target) => `<Relationship Id="${id}" Type="${rel}/${kind}" Target="${target}"/>`;

// Store the XML and already compressed PNGs without recompression (ZIP method 0).
const crcTable = Uint32Array.from({ length: 256 }, (_, v) => {
  for (let i = 0; i < 8; i++) v = v & 1 ? (v >>> 1) ^ 0xedb88320 : v >>> 1;
  return v;
});
function pack(files) {
  const local = [], directory = [];
  let offset = 0, directorySize = 0;
  for (const [path, data] of files) {
    const name = encode(path), bytes = typeof data === 'string' ? encode(data) : data;
    let crc = 0xffffffff;
    for (const b of bytes) crc = (crc >>> 8) ^ crcTable[(crc ^ b) & 255];
    const record = new DataView(new ArrayBuffer(30));
    record.setUint32(0, 0x04034b50, true);
    record.setUint16(4, 20, true);
    record.setUint16(12, 33, true);
    record.setUint32(14, crc ^ 0xffffffff, true);
    record.setUint32(18, bytes.length, true);
    record.setUint32(22, bytes.length, true);
    record.setUint16(26, name.length, true);
    const central = new DataView(new ArrayBuffer(46));
    central.setUint32(0, 0x02014b50, true);
    central.setUint16(4, 20, true);
    new Uint8Array(central.buffer, 6, 26).set(new Uint8Array(record.buffer, 4, 26));
    central.setUint32(42, offset, true);
    directory.push(central, name);
    local.push(record, name, bytes);
    offset += 30 + name.length + bytes.length;
    directorySize += 46 + name.length;
  }
  if (files.size > 65535 || offset + directorySize > 0xffffffff) throw Error('檔案過大，請分批匯出');
  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true);
  for (const key of [8, 10]) end.setUint16(key, files.size, true);
  end.setUint32(12, directorySize, true);
  end.setUint32(16, offset, true);
  return new Blob([...local, ...directory, end], { type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' });
}

const paragraph = (body, height, center = false, next = false) => `<w:p><w:pPr>${next ? '<w:pageBreakBefore/>' : ''}<w:autoSpaceDE w:val="0"/><w:autoSpaceDN w:val="0"/><w:snapToGrid w:val="0"/><w:spacing w:before="0" w:after="0" w:line="${twips(height)}" w:lineRule="exact"/><w:jc w:val="${center ? 'center' : 'left'}"/><w:rPr><w:sz w:val="2"/></w:rPr></w:pPr>${body}</w:p>`;
const textRun = (text, size) => `<w:r><w:rPr><w:rFonts w:ascii="Times New Roman" w:hAnsi="Times New Roman" w:eastAsia="DFKai-SB" w:hint="eastAsia"/><w:sz w:val="${Math.round(size * 2)}"/></w:rPr><w:t xml:space="preserve">${esc(text)}</w:t></w:r>`;
const border = edge => `<w:${edge} w:val="single" w:sz="5" w:color="000000"/>`;
function table(widths, left, rows, header = false) {
  const width = widths.reduce((a, b) => a + b, 0);
  const borders = header ? '' : ['top','left','bottom','right','insideH','insideV'].map(border).join('');
  const margins = ['top','left','bottom','right'].map(edge => `<w:${edge} w:w="${!header && ['left','right'].includes(edge) ? 60 : 0}" w:type="dxa"/>`).join('');
  return `<w:tbl><w:tblPr><w:tblW w:w="${twips(width)}" w:type="dxa"/><w:tblInd w:w="${twips(left + (header ? 0 : 3))}" w:type="dxa"/><w:tblBorders>${borders}</w:tblBorders><w:tblLayout w:type="fixed"/><w:tblCellMar>${margins}</w:tblCellMar></w:tblPr><w:tblGrid>${widths.map(w => `<w:gridCol w:w="${twips(w)}"/>`).join('')}</w:tblGrid>${rows}</w:tbl>`;
}
const tr = (height, cells) => `<w:tr><w:trPr><w:cantSplit/><w:trHeight w:val="${twips(height)}" w:hRule="exact"/></w:trPr>${cells}</w:tr>`;
function tc(c, content) {
  const hidden = (c.openTop ? '<w:top w:val="nil"/>' : '') + (c.openBottom ? '<w:bottom w:val="nil"/>' : '');
  return `<w:tc><w:tcPr><w:tcW w:w="${twips(c.width)}" w:type="dxa"/>${c.span > 1 ? `<w:gridSpan w:val="${c.span}"/>` : ''}${c.down ? '<w:vMerge w:val="restart"/>' : c.continue ? '<w:vMerge/>' : ''}${hidden ? `<w:tcBorders>${hidden}</w:tcBorders>` : ''}<w:vAlign w:val="${c.top ? 'top' : 'center'}"/></w:tcPr>${content || '<w:p/>'}</w:tc>`;
}

export function guildWord(sheets) {
  const files = new Map(), imageIDs = new Map(), links = [];
  let serial = 0;
  function picture({ img, w, h }) {
    if (!imageIDs.has(img)) {
      const id = 'img' + (imageIDs.size + 1), path = `media/${id}.png`;
      files.set('word/' + path, Uint8Array.from(atob(img.src.split(',')[1]), ch => ch.charCodeAt(0)));
      links.push(relationship(id, 'image', path));
      imageIDs.set(img, id);
    }
    const id = ++serial, extent = `cx="${emu(w)}" cy="${emu(h)}"`;
    return `<w:r><w:drawing><wp:inline distT="0" distB="0" distL="0" distR="0"><wp:extent ${extent}/><wp:docPr id="${id}" name="Picture ${id}"/><a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:pic><pic:nvPicPr><pic:cNvPr id="${id}" name="Picture ${id}"/><pic:cNvPicPr/></pic:nvPicPr><pic:blipFill><a:blip r:embed="${imageIDs.get(img)}"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill><pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext ${extent}/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr></pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r>`;
  }
  function page(s, i) {
    let out = paragraph('', s.top - (s.logo ? 56 : 0), false, i > 0);
    if (s.logo) {
      const logo = paragraph(picture({ img: s.logo, w: 53, h: 46 }), 50);
      const heading = s.title.split('\n').map(line => paragraph(textRun(line, 17), 22)).join('');
      out += table([62, 290], s.kind === 'front' ? 166.8 : 145.5, tr(55, tc({ width: 62 }, logo) + tc({ width: 290 }, heading)), true) + paragraph('', 1);
    }
    const continuation = [];
    const rows = s.rows.map(({ height, cells }, idx) => {
      const all = [...cells, ...(continuation[idx] || [])].sort((a, b) => a.col - b.col);
      return tr(height, all.map(c => {
        if (c.continue) return tc(c, '');
        for (let k = 1; k < c.down; k++) (continuation[idx + k] ||= []).push({ col: c.col, width: c.width, continue: true });
        let body = c.top ? paragraph('', 4) : '';
        if (c.text) body += c.lines.map(t => paragraph(textRun(t, c.size), c.size * c.leading, c.center)).join('');
        if (c.text && c.pictures.length) body += paragraph('', 2);
        if (c.pictures.length) body += paragraph(c.pictures.map(picture).join(textRun(' ', 6)), c.inkHeight + 4, true);
        return tc(c, body || paragraph('', 2));
      }).join(''));
    }).join('');
    out += table(s.widths, s.left, rows);
    if (s.footer) out += paragraph('', 803 - s.top - s.rows.reduce((n, r) => n + r.height, 0)) + paragraph(textRun(s.footer, 12), 16, true);
    return out;
  }
  const pages = sheets.map(page).join('');
  files.set('[Content_Types].xml', xml + '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="png" ContentType="image/png"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>');
  files.set('_rels/.rels', relationships(relationship('document', 'officeDocument', 'word/document.xml')));
  files.set('word/_rels/document.xml.rels', relationships(links.join('')));
  files.set('word/document.xml', xml + `<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="${rel}" xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture"><w:body>${pages}<w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:left="0" w:right="0" w:top="0" w:bottom="0" w:header="0" w:footer="0" w:gutter="0"/></w:sectPr></w:body></w:document>`);
  return pack(files);
}
