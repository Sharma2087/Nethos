// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

// Keep normal cards at print-friendly resolution without allocating an unbounded bitmap.
export function snapshotScale(width: number, height: number): number {
  if (!(width > 0 && height > 0)) throw new Error('This view has no image yet.');
  const scale = Math.min(3, 8192 / width, 8192 / height, Math.sqrt(16_000_000 / width / height));
  if (!(scale >= 1)) throw new Error('This view is too large to copy. Open a smaller view and try again.');
  return scale;
}

export function snapshotFileName(title: string): string {
  return (title.replace(/[<>:"/\\|?*\u0000-\u001f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 96).replace(/[. ]+$/, '') || 'Nethos snapshot') + '.png';
}

const omit = '[data-snapshot-omit], .wg-tip, .tp-tip, .burnup-cross, details:not([open]), script, iframe, object, embed, form, input, textarea, select';
const svgPaint = ['color', 'fill', 'fill-opacity', 'stroke', 'stroke-width', 'stroke-opacity', 'stroke-dasharray', 'opacity', 'font-family', 'font-size', 'font-weight'];

// The image library copies SVG subtrees as vectors. Resolve their stylesheet-based paints
// while the copy is still in the themed document, including paths that use CSS variables.
function fixVectorPaint(sheet: HTMLElement) {
  sheet.querySelectorAll<SVGElement>('svg *').forEach(node => {
    const style = getComputedStyle(node);
    for (const key of svgPaint) node.style.setProperty(key, style.getPropertyValue(key));
  });
}

export async function renderSnapshot(root: HTMLElement, title: string, context?: string): Promise<Blob> {
  const sources = [...root.querySelectorAll<HTMLElement>('[data-snapshot-content]')].filter(el => el.closest('[data-snapshot-root]') === root);
  if (!sources.length) throw new Error('This view has no image yet.');
  const doc = document.createElement('template').content.ownerDocument;
  const stage = document.createElement('div');
  stage.className = 'snapshot-stage';
  stage.inert = true;
  stage.setAttribute('aria-hidden', 'true');
  const sheet = document.createElement('article');
  sheet.className = 'snapshot-sheet';
  const header = document.createElement('header');
  const heading = document.createElement('strong');
  heading.textContent = title;
  const stamp = document.createElement('small');
  stamp.textContent = [context, 'Captured ' + new Date().toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })].filter(Boolean).join(' · ');
  header.append(heading, stamp);
  sheet.append(header);
  let width = 0;
  for (const source of sources) {
    const content = doc.importNode(source, true);
    content.querySelectorAll(omit).forEach(el => el.remove());
    if (content.querySelector('.spin, .designed-chart:not(:has(svg, [role="status"]))')) throw new Error('The chart is still rendering. Try again in a moment.');
    if (content.getElementsByTagName('*').length > 5000) throw new Error('This view is too large to copy. Open a smaller view and try again.');
    // Only include images already provided by the renderer. Copying never resolves remote attachments.
    if (content.tagName === 'IMG') content.style.width = source.offsetWidth + 'px';
    const images = content.tagName === 'IMG'
      ? [content as HTMLImageElement] : [...content.querySelectorAll('img')];
    for (const img of images) {
      img.removeAttribute('srcset');
      const src = img.getAttribute('src') ?? '';
      if (!src.startsWith('data:image/') && !src.startsWith('blob:' + location.origin + '/')) {
        if (img === content) throw new Error('This view has no local image to copy.');
        img.replaceWith(img.alt);
      } else img.loading = 'eager';
    }
    width = Math.max(width, source.offsetWidth, source.scrollWidth);
    sheet.append(content);
  }
  // The workflow board uses the map/list container for its connectors and responsive layout.
  if (root.classList.contains('wf-map')) {
    sheet.classList.add('wf-map');
    sheet.dataset.layout = root.dataset.layout;
  }
  sheet.style.width = Math.max(240, width + 40) + 'px';
  stage.append(sheet);
  document.body.append(stage);
  try {
    await Promise.all([...sheet.querySelectorAll('img')].map(img => img.decode()));
    // Scroll containers (faceted charts and wide tables) expand only in the exported sheet.
    if (sheet.scrollWidth > sheet.clientWidth) sheet.style.width = (sheet.scrollWidth + 20) + 'px';
    const pixelRatio = snapshotScale(sheet.offsetWidth, sheet.offsetHeight);
    fixVectorPaint(sheet);
    const { toBlob } = await import('html-to-image');
    const blob = await toBlob(sheet, { pixelRatio, skipFonts: true, backgroundColor: getComputedStyle(sheet).backgroundColor });
    if (!blob?.size) throw new Error('The image could not be created. Try again.');
    return blob;
  } finally {
    stage.remove();
  }
}

/** A chart in an isolated frame exports its current selection as a static vector image. */
export async function renderVectorSnapshot(svg: string, title: string, width: number) {
  const stage = document.createElement('div');
  stage.className = 'snapshot-stage';
  stage.dataset.snapshotRoot = '';
  const image = document.createElement('img');
  image.dataset.snapshotContent = '';
  const url = URL.createObjectURL(new Blob([svg], {type:'image/svg+xml'}));
  try {
    image.src = url;
    await image.decode();
    image.style.width = Math.max(240, Math.min(1600, image.naturalWidth || width)) + 'px';
    stage.append(image);
    document.body.append(stage);
    return await renderSnapshot(stage, title);
  } finally { stage.remove(); URL.revokeObjectURL(url); }
}
