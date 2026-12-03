/**
 * Hands a file to the browser to save as `name`, as a download: through a
 * link to it in this page's memory, followed at once, and let go of a
 * minute later, once every browser has read it. In a file of its own so
 * that tests can stand in for it.
 */
export function saveFile(file: Blob, name: string): void {
  const url = URL.createObjectURL(file);
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  link.hidden = true;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}
