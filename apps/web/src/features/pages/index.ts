// Pages the bot can share (M2, T50): the page card, the reader, the CSV table, and the locked
// frame for HTML and PDF pages. register.ts adds the card to the chat.

export { fetchPageText, frameUrl, getPage, openPage, pageFileUrl } from "./api";
export { type CsvTable, numericColumns, parseCsv, parseCsvRows } from "./csv";
export { frameLoads, inFrame, KIND_ICON, previewLines, printsHere, whenText } from "./logic";
export { PageCard } from "./PageCard";
export { PageFrame } from "./PageFrame";
export { PageReader } from "./PageReader";
