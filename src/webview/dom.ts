export function el<K extends keyof HTMLElementTagNameMap>(tag: K, className = '', text = ''): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  node.className = className;
  node.textContent = text;
  return node;
}

export function fileLink(path: string, open: (path: string) => void): HTMLButtonElement {
  const button = el('button', 'quiet file', path);
  button.addEventListener('click', () => open(path));
  return button;
}
