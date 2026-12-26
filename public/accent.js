// La couleur de départ est locale. Le thème choisit la variante lisible.
(() => {
  const key = 'tracker-dashboard-accent';
  const root = document.documentElement;
  const picker = document.getElementById('accent-custom');
  const palette = document.getElementById('accent-palette');
  const colors = [
    ['Vert', '#4ade80'], ['Turquoise', '#2dd4bf'], ['Bleu', '#60a5fa'], ['Indigo', '#959aff'],
    ['Violet', '#c084fc'], ['Rose', '#f472b6'], ['Abricot', '#fbad76'], ['Gris', '#a8b6ca'],
  ];

  // Ajuster seulement si nécessaire pour garder un contraste de 4,5:1
  // sur la surface du tableau de bord et sur les boutons pleins.
  function variant(hex, light) {
    const channels = hex.slice(1).match(/../g).map(pair => parseInt(pair, 16));
    const linear = value => value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
    for (let step = 0; step <= 20; step++) {
      const rgb = channels.map(c => Math.round(c + ((light ? 0 : 255) - c) * step / 20));
      const [r, g, b] = rgb.map(c => linear(c / 255));
      const luminance = 0.2126 * r + 0.7152 * g + 0.0722 * b;
      if (light ? luminance <= 0.16 : luminance >= 0.25) return 'rgb(' + rgb.join(',') + ')';
    }
  }

  function apply(hex) {
    const custom = /^#[0-9a-f]{6}$/.test(hex) && hex !== colors[0][1];
    root.toggleAttribute('data-accent', custom);
    if (custom) {
      root.style.setProperty('--chosen-light', variant(hex, true));
      root.style.setProperty('--chosen-dark', variant(hex, false));
    }
    picker.value = custom ? hex : colors[0][1];
    for (const button of palette.children) {
      button.setAttribute('aria-pressed', String(button.value === picker.value));
    }
  }

  function save() {
    if (root.hasAttribute('data-accent')) localStorage.setItem(key, picker.value);
    else localStorage.removeItem(key);
  }

  for (const [label, hex] of colors) {
    const button = document.createElement('button');
    button.type = 'button';
    button.title = label;
    button.setAttribute('aria-label', label);
    button.style.setProperty('--sample', hex);
    button.value = hex;
    button.onclick = () => { apply(hex); save(); };
    palette.append(button);
  }
  picker.addEventListener('input', () => apply(picker.value));
  picker.addEventListener('change', save);
  document.getElementById('accent-reset').onclick = () => { apply(null); save(); };
  apply(localStorage.getItem(key));
})();
