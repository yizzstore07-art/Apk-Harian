/** Konfigurasi Tailwind untuk Syarif Workspace (compile lokal, pengganti CDN). */
module.exports = {
  darkMode: 'class',
  content: ['./www-src/index.html', './www-src/team-views.html', './www-src/market.js', './www-src/ak-client.js'],
  theme: {
    extend: {
      fontFamily: {
        sans: ['"Plus Jakarta Sans"', '-apple-system', 'BlinkMacSystemFont', 'sans-serif'],
      },
    },
  },
};
