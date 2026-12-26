export function saveCopy(data: Blob, path: string) {
  const link = document.createElement("a");
  const url = URL.createObjectURL(data);
  link.download = path.split("/").at(-1)!;
  link.href = url;
  try {
    link.click();
  } finally {
    window.setTimeout(() => URL.revokeObjectURL(url), 30000);
  }
}
