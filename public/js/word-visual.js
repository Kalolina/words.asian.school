// Shared word visual renderer: shows a word's image when the data provides
// one (words whose emoji is a poor match), otherwise the emoji itself.
// Used by the spelling game and the word list page.

/**
 * Render item.image (path) or item.emoji into container.
 * @param {HTMLElement} container
 * @param {{ image?: string|null, emoji?: string, word?: string }} item
 */
export function renderWordVisual(container, item) {
  container.textContent = '';
  if (item.image) {
    const img = document.createElement('img');
    img.src = item.image;
    img.alt = item.word ?? '';
    img.className = 'word-visual-img';
    container.appendChild(img);
    return;
  }
  container.textContent = item.emoji ?? '❓';
}