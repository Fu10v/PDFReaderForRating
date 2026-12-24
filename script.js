pdfjsLib.GlobalWorkerOptions.workerSrc = "https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js";

const pdfFileInput = document.getElementById("pdfInput");
const statusElement = document.getElementById("status");
const documentTitleElement = document.getElementById("docTitle");
const tableContainerElement = document.getElementById("tableContainer");
const tableHeadElement = document.querySelector("#ratingTable thead");
const tableBodyElement = document.querySelector("#ratingTable tbody");

pdfFileInput.addEventListener("change", handleFileSelection);

function handleFileSelection(event) {
  const selectedFile = event.target.files[0];
  if (!selectedFile) return;

  if (!selectedFile.name.toLowerCase().endsWith(".pdf")) {
    setStatus("Оберіть файл формату PDF.", true);
    return;
  }

  setStatus("Зчитування файлу...");

  const fileReader = new FileReader();
  fileReader.onload = () => readPdfFile(fileReader.result);
  fileReader.onerror = () => setStatus("Помилка читання файлу.", true);
  fileReader.readAsArrayBuffer(selectedFile);
}

async function readPdfFile(arrayBuffer) {
  try {
    const pdfDocument = await pdfjsLib.getDocument({
      data: new Uint8Array(arrayBuffer)
    }).promise;
    const pages = [];

    for (let pageNumber = 1; pageNumber <= pdfDocument.numPages; pageNumber++) {
      const currentPage = await pdfDocument.getPage(pageNumber);
      const textContent = await currentPage.getTextContent();
      pages.push(groupItemsToLines(textContent.items));
    }

    const parsedData = parseRatingTable(pages);
    renderTable(parsedData.titleLines, parsedData.headers, parsedData.rows);
    setStatus(`Готово. Записів: ${parsedData.rows.length}.`);
  } catch (error) {
    console.error(error);
    setStatus("Не вдалося прочитати PDF.", true);
  }
}

function groupItemsToLines(textItems) {
  const tokens = textItems
    .filter((textItem) => textItem.str && textItem.str.trim() !== "")
    .map((textItem) => ({
      text: textItem.str,
      coordinateX: textItem.transform[4],
      coordinateY: textItem.transform[5],
      endCoordinateX: textItem.transform[4] + (textItem.width || 0)
    }));

  tokens.sort((firstToken, secondToken) =>
    Math.abs(secondToken.coordinateY - firstToken.coordinateY) > 4
      ? secondToken.coordinateY - firstToken.coordinateY
      : firstToken.coordinateX - secondToken.coordinateX
  );

  const lines = [];
  for (const token of tokens) {
    const lastLine = lines[lines.length - 1];
    if (lastLine && Math.abs(token.coordinateY - lastLine.coordinateY) <= 4) {
      lastLine.items.push(token);
    } else {
      lines.push({ coordinateY: token.coordinateY, items: [token] });
    }
  }

  return lines.map((line) => {
    line.items.sort(
      (firstItem, secondItem) => firstItem.coordinateX - secondItem.coordinateX
    );
    const chunks = [];

    for (const textItem of line.items) {
      const previousChunk = chunks[chunks.length - 1];
      if (!previousChunk) {
        chunks.push({
          text: textItem.text,
          coordinateX: textItem.coordinateX,
          endCoordinateX: textItem.endCoordinateX
        });
        continue;
      }

      const horizontalGap = textItem.coordinateX - previousChunk.endCoordinateX;
      if (horizontalGap <= 8) {
        previousChunk.text += (horizontalGap > 1.5 ? " " : "") + textItem.text;
        previousChunk.endCoordinateX = Math.max(
          previousChunk.endCoordinateX,
          textItem.endCoordinateX
        );
      } else {
        chunks.push({
          text: textItem.text,
          coordinateX: textItem.coordinateX,
          endCoordinateX: textItem.endCoordinateX
        });
      }
    }

    const cleanChunks = chunks.map((chunk) => ({
      ...chunk,
      text: chunk.text.replace(/\s+/g, " ").trim()
    }));

    return {
      coordinateY: line.coordinateY,
      chunks: cleanChunks,
      fullText: cleanChunks.map((chunk) => chunk.text).join(" ")
    };
  });
}

function parseRatingTable(pages) {
  let headerPageIndex = 0;
  let headerLineIndex = -1;

  for (let pageIndex = 0; pageIndex < pages.length; pageIndex++) {
    const foundIndex = pages[pageIndex].findIndex(isHeaderLine);
    if (foundIndex !== -1) {
      headerPageIndex = pageIndex;
      headerLineIndex = foundIndex;
      break;
    }
  }

  if (headerLineIndex === -1) {
    return {
      titleLines: [],
      headers: ["Вміст"],
      rows: pages.flat().map((line) => [line.fullText])
    };
  }

  const titleLines = pages[headerPageIndex]
    .slice(0, headerLineIndex)
    .map((line) => line.fullText);

  const headerLine = pages[headerPageIndex][headerLineIndex];
  const headerColumns = headerLine.chunks.map((chunk) => ({ ...chunk }));
  let dataStartIndex = headerLineIndex + 1;

  const nextLine = pages[headerPageIndex][dataStartIndex];
  if (isHeaderSecondLine(nextLine, headerLine)) {
    for (const chunk of nextLine.chunks) {
      const chunkCenter = (chunk.coordinateX + chunk.endCoordinateX) / 2;
      let nearestColumnIndex = 0;
      let minimumDistance = Infinity;

      headerColumns.forEach((headerColumn, columnIndex) => {
        const columnCenter =
          (headerColumn.coordinateX + headerColumn.endCoordinateX) / 2;
        const distance = Math.abs(columnCenter - chunkCenter);
        if (distance < minimumDistance) {
          minimumDistance = distance;
          nearestColumnIndex = columnIndex;
        }
      });

      headerColumns[nearestColumnIndex].text += " " + chunk.text;
    }
    dataStartIndex++;
  }

  const columnBoundaries = [];
  for (let columnIndex = 0; columnIndex < headerColumns.length - 1; columnIndex++) {
    const currentColumnCenter =
      (headerColumns[columnIndex].coordinateX +
        headerColumns[columnIndex].endCoordinateX) /
      2;
    const nextColumnCenter =
      (headerColumns[columnIndex + 1].coordinateX +
        headerColumns[columnIndex + 1].endCoordinateX) /
      2;
    columnBoundaries.push((currentColumnCenter + nextColumnCenter) / 2);
  }

  const headers = headerColumns.map((headerColumn) => headerColumn.text);
  const rows = [];

  for (let pageIndex = headerPageIndex; pageIndex < pages.length; pageIndex++) {
    const pageLines = pages[pageIndex];
    const firstLineIndex = pageIndex === headerPageIndex ? dataStartIndex : 0;

    for (let lineIndex = firstLineIndex; lineIndex < pageLines.length; lineIndex++) {
      const currentLine = pageLines[lineIndex];

      if (currentLine.coordinateY < 40 && /^\d+$/.test(currentLine.fullText)) {
        continue;
      }

      const cells = new Array(headers.length).fill("");
      for (const chunk of currentLine.chunks) {
        let targetColumnIndex = columnBoundaries.length;
        for (
          let boundaryIndex = 0;
          boundaryIndex < columnBoundaries.length;
          boundaryIndex++
        ) {
          if (chunk.coordinateX < columnBoundaries[boundaryIndex]) {
            targetColumnIndex = boundaryIndex;
            break;
          }
        }
        cells[targetColumnIndex] = cells[targetColumnIndex]
          ? `${cells[targetColumnIndex]} ${chunk.text}`
          : chunk.text;
      }

      if (rows.length > 0 && !cells[1] && !cells[2]) {
        const previousRow = rows[rows.length - 1];
        cells.forEach((cellValue, columnIndex) => {
          if (cellValue) {
            previousRow[columnIndex] = previousRow[columnIndex]
              ? `${previousRow[columnIndex]} ${cellValue}`
              : cellValue;
          }
        });
      } else {
        rows.push(cells);
      }
    }
  }

  return { titleLines, headers, rows };
}

function isHeaderLine(line) {
  const lowerCaseText = line.fullText.toLowerCase();
  return (
    /п\.?\s*і\.?\s*б/.test(lowerCaseText) &&
    /рейтинг/.test(lowerCaseText) &&
    /груп/.test(lowerCaseText)
  );
}

function isHeaderSecondLine(line, headerLine) {
  if (!line || !headerLine) return false;
  if (headerLine.coordinateY - line.coordinateY > 25) return false;
  return /інформац/i.test(line.fullText) && !/\d+[.,]\d+/.test(line.fullText);
}

function renderTable(titleLines, headers, rows) {
  documentTitleElement.innerHTML = "";
  for (const titleLine of titleLines) {
    const paragraph = document.createElement("p");
    paragraph.textContent = titleLine;
    documentTitleElement.appendChild(paragraph);
  }

  tableHeadElement.innerHTML = "";
  const headerRow = document.createElement("tr");
  for (const headerText of headers) {
    const headerCell = document.createElement("th");
    headerCell.textContent = headerText;
    headerRow.appendChild(headerCell);
  }
  tableHeadElement.appendChild(headerRow);

  tableBodyElement.innerHTML = "";
  for (const row of rows) {
    const tableRow = document.createElement("tr");
    for (const cellText of row) {
      const tableCell = document.createElement("td");
      tableCell.textContent = cellText;
      tableRow.appendChild(tableCell);
    }
    tableBodyElement.appendChild(tableRow);
  }

  tableContainerElement.style.display = "block";
}

function setStatus(message, isError = false) {
  statusElement.textContent = message;
  statusElement.className = isError ? "status error" : "status";
}