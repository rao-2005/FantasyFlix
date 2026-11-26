/** Open a web page in the person's own browser (the app itself refuses to open new windows). */
export function openExternal(url: string) {
  if (!url.startsWith('https://')) return;
  const shell = (window as any).require?.('electron')?.shell;
  if (shell) void shell.openExternal(url);
  else window.open(url, '_blank');
}
