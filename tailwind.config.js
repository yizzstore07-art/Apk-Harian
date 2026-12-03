/** Konfigurasi Tailwind untuk Syarif Workspace (compile lokal, pengganti CDN). */
module.exports = {
  content: ['./www-src/index.html'],
  theme: {
    extend: {
      fontFamily: {
        sans: ['"Plus Jakarta Sans"', '-apple-system', 'BlinkMacSystemFont', 'sans-serif'],
      },
    },
  },
};
