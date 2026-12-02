export function curriculumBoards() {
  const stateBoards = (process.env.KB_STATE_BOARDS ?? "Karnataka State Board")
    .split(",").map(board => board.trim()).filter(Boolean);
  return [...new Set(["CBSE", "ICSE", ...stateBoards])];
}

export function textbookLimitBytes() {
  const megabytes = Number(process.env.MAX_UPLOAD_MB ?? 15);
  return Number.isSafeInteger(megabytes) && megabytes > 0 ? megabytes * 1024 ** 2 : 15 * 1024 ** 2;
}
