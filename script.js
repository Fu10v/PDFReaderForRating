pdfjsLib.GlobalWorkerOptions.workerSrc ="https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js";

const pdfInput = document.getElementById("pdfInput");
const statusEl = document.getElementById("status");
const docTitleEl = document.getElementById("docTitle");
const tableContainer = document.getElementById("tableContainer");
const tableHead = document.querySelector("#ratingTable thead");
const tableBody = document.querySelector("#ratingTable tbody");

pdfInput.addEventListener("change", (event) => {
  const file = event.target.files[0];
  if (!file) return;

  if (!file.name.toLowerCase().endsWith(".pdf")) {
    setStatus("Оберіть файл формату PDF.", true);
    return;
  }

  setStatus("Зчитування файлу...");

  const reader = new FileReader();
  reader.onload = () => readPdf(reader.result);
  reader.onerror = () => setStatus("Помилка читання файлу.", true);
  reader.readAsArrayBuffer(file);
});

async function readPdf(arrayBuffer) {
  try {
    const pdf = await pdfjsLib.getDocument({ data: new Uint8Array(arrayBuffer) }).promise;
    const pages = [];

    for (let p = 1; p <= pdf.numPages; p++) {
      const page = await pdf.getPage(p);
      const content = await page.getTextContent();
      pages.push(groupItemsToLines(content.items));
    }

    const data = parseRatingTable(pages);
    renderTable(data.titleLines, data.headers, data.rows);
    setStatus(`Готово. Записів: ${data.rows.length}.`);
  } catch (err) {
    console.error(err);
    setStatus("Не вдалося прочитати PDF.", true);
  }
}

function groupItemsToLines(items) {
  const tokens = items
    .filter((item) => item.str && item.str.trim() !== "")
    .map((item) => ({
      str: item.str,
      x: item.transform[4],
      y: item.transform[5],
      xEnd: item.transform[4] + (item.width || 0)
    }));

  tokens.sort((a, b) => (Math.abs(b.y - a.y) > 4 ? b.y - a.y : a.x - b.x));

  const lines = [];
  for (const token of tokens) {
    const last = lines[lines.length - 1];
    if (last && Math.abs(token.y - last.y) <= 4) {
      last.items.push(token);
    } else {
      lines.push({ y: token.y, items: [token] });
    }
  }

  return lines.map((line) => {
    line.items.sort((a, b) => a.x - b.x);
    const chunks = [];

    for (const item of line.items) {
      const prev = chunks[chunks.length - 1];
      if (!prev) {
        chunks.push({ text: item.str, x: item.x, xEnd: item.xEnd });
        continue;
      }

      const gap = item.x - prev.xEnd;
      if (gap <= 8) {
        prev.text += (gap > 1.5 ? " " : "") + item.str;
        prev.xEnd = Math.max(prev.xEnd, item.xEnd);
      } else {
        chunks.push({ text: item.str, x: item.x, xEnd: item.xEnd });
      }
    }

    const cleanChunks = chunks.map((c) => ({
      ...c,
      text: c.text.replace(/\s+/g, " ").trim()
    }));

    return {
      y: line.y,
      chunks: cleanChunks,
      fullText: cleanChunks.map((c) => c.text).join(" ")
    };
  });
}

function isHeaderLine(line) {
  const t = line.fullText.toLowerCase();
  return /п\.?\s*і\.?\s*б/.test(t) && /рейтинг/.test(t) && /груп/.test(t);
}

function isHeaderSecondLine(line, headerLine) {
  if (!line || !headerLine) return false;
  if (headerLine.y - line.y > 25) return false;
  return /інформац/i.test(line.fullText) && !/\d+[.,]\d+/.test(line.fullText);
}

function parseRatingTable(pages) {
  let headerPage = 0;
  let headerIndex = -1;

  for (let p = 0; p < pages.length; p++) {
    const idx = pages[p].findIndex(isHeaderLine);
    if (idx !== -1) {
      headerPage = p;
      headerIndex = idx;
      break;
    }
  }

  if (headerIndex === -1) {
    return {
      titleLines: [],
      headers: ["Вміст"],
      rows: pages.flat().map((l) => [l.fullText])
    };
  }

  const titleLines = pages[headerPage].slice(0, headerIndex).map((l) => l.fullText);
  const headerCols = pages[headerPage][headerIndex].chunks.map((c) => ({ ...c }));
  let startIdx = headerIndex + 1;

  const nextLine = pages[headerPage][startIdx];
  if (isHeaderSecondLine(nextLine, pages[headerPage][headerIndex])) {
    for (const chunk of nextLine.chunks) {
      const center = (chunk.x + chunk.xEnd) / 2;
      let bestIdx = 0;
      let minDist = Infinity;

      headerCols.forEach((col, idx) => {
        const colCenter = (col.x + col.xEnd) / 2;
        const dist = Math.abs(colCenter - center);
        if (dist < minDist) {
          minDist = dist;
          bestIdx = idx;
        }
      });

      headerCols[bestIdx].text += " " + chunk.text;
    }
    startIdx++;
  }

  const boundaries = [];
  for (let i = 0; i < headerCols.length - 1; i++) {
    const c1 = (headerCols[i].x + headerCols[i].xEnd) / 2;
    const c2 = (headerCols[i + 1].x + headerCols[i + 1].xEnd) / 2;
    boundaries.push((c1 + c2) / 2);
  }

  const headers = headerCols.map((c) => c.text);
  const rows = [];

  for (let p = headerPage; p < pages.length; p++) {
    const lines = pages[p];
    let i = p === headerPage ? startIdx : 0;

    while (i < lines.length) {
      const line = lines[i];

      if (isHeaderLine(line)) {
        i++;
        if (isHeaderSecondLine(lines[i], line)) i++;
        continue;
      }

      if (line.y < 40 && /^\d+$/.test(line.fullText)) {
        i++;
        continue;
      }

      const cells = new Array(headers.length).fill("");
      for (const chunk of line.chunks) {
        let col = boundaries.length;
        for (let b = 0; b < boundaries.length; b++) {
          if (chunk.x < boundaries[b]) {
            col = b;
            break;
          }
        }
        cells[col] = cells[col] ? `${cells[col]} ${chunk.text}` : chunk.text;
      }

      if (rows.length > 0 && !cells[0] && !cells[1]) {
        const prev = rows[rows.length - 1];
        cells.forEach((val, idx) => {
          if (val) prev[idx] = prev[idx] ? `${prev[idx]} ${val}` : val;
        });
      } else {
        rows.push(cells);
      }

      i++;
    }
  }

  return { titleLines, headers, rows };
}

function renderTable(titleLines, headers, rows) {
  docTitleEl.innerHTML = "";
  for (const text of titleLines) {
    const p = document.createElement("p");
    p.textContent = text;
    docTitleEl.appendChild(p);
  }

  tableHead.innerHTML = "";
  const trHead = document.createElement("tr");
  for (const h of headers) {
    const th = document.createElement("th");
    th.textContent = h;
    trHead.appendChild(th);
  }
  tableHead.appendChild(trHead);

  tableBody.innerHTML = "";
  for (const row of rows) {
    const tr = document.createElement("tr");
    for (const cell of row) {
      const td = document.createElement("td");
      td.textContent = cell;
      tr.appendChild(td);
    }
    tableBody.appendChild(tr);
  }

  tableContainer.style.display = "block";
}

function setStatus(msg, isError = false) {
  statusEl.textContent = msg;
  statusEl.className = isError ? "status error" : "status";
}