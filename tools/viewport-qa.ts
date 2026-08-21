// Dev-only harness. Media queries resolve against the iframe width, so a
// desktop Chrome window can drive every breakpoint with a live rAF loop.

interface ViewportSize {
  width: number;
  height: number;
}

const DEFAULT_SIZES = '320x720,375x812,768x1024';

function viewportSize(pair: string): ViewportSize {
  const [width = '', height = ''] = pair.split('x');
  return { width: Number(width), height: Number(height) };
}

const rawSizes = new URLSearchParams(location.search).get('sizes') ?? DEFAULT_SIZES;
const sizes = rawSizes.split(',').map(viewportSize);

for (const { width, height } of sizes) {
  const figure = document.createElement('figure');
  const caption = document.createElement('figcaption');
  caption.textContent = `${width}×${height}`;
  const frame = document.createElement('iframe');
  frame.title = `${width} by ${height} game viewport`;
  frame.width = String(width);
  frame.height = String(height);
  frame.src = `/?qa-viewport=${width}`;
  figure.append(caption, frame);
  document.body.append(figure);
}
