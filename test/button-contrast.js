// Runs inside Chromium so transparency, color-mix and inherited text colors use the real cascade.
export function buttonContrast(button) {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 1;
  const context = canvas.getContext('2d');
  const layers = [];
  for (let node = button; node; node = node.parentElement) layers.unshift(getComputedStyle(node).backgroundColor);
  context.fillStyle = '#fff'; context.fillRect(0, 0, 1, 1);
  for (const color of layers) { context.fillStyle = color; context.fillRect(0, 0, 1, 1); }
  const background = [...context.getImageData(0, 0, 1, 1).data];
  const luminance = rgba => rgba.slice(0, 3).map(value => value / 255)
    .map(value => value <= .04045 ? value / 12.92 : ((value + .055) / 1.055) ** 2.4)
    .reduce((sum, value, index) => sum + value * [.2126, .7152, .0722][index], 0);
  const text = [];
  const walker = document.createTreeWalker(button, NodeFilter.SHOW_TEXT);
  while (walker.nextNode()) {
    const node = walker.currentNode;
    if (!node.textContent.trim() || !node.parentElement.checkVisibility()) continue;
    const style = getComputedStyle(node.parentElement);
    const innerLayers = []; let opacity = 1;
    for (let parent = node.parentElement; parent !== button; parent = parent.parentElement) {
      const layer = getComputedStyle(parent); innerLayers.unshift(layer.backgroundColor); opacity *= Number(layer.opacity);
    }
    context.clearRect(0, 0, 1, 1);
    context.fillStyle = `rgb(${background.slice(0, 3).join(',')})`; context.fillRect(0, 0, 1, 1);
    for (const color of innerLayers) { context.fillStyle = color; context.fillRect(0, 0, 1, 1); }
    const textBackground = [...context.getImageData(0, 0, 1, 1).data];
    context.globalAlpha = opacity; context.fillStyle = style.color; context.fillRect(0, 0, 1, 1);
    context.globalAlpha = 1;
    const values = [luminance(textBackground), luminance([...context.getImageData(0, 0, 1, 1).data])].sort((a, b) => b - a);
    text.push({ text: node.textContent.trim(), color: style.color, ratio: (values[0] + .05) / (values[1] + .05) });
  }
  const style = getComputedStyle(button);
  return { background: style.backgroundColor, color: style.color, opacity: style.opacity, outline: style.outlineStyle, text };
}
