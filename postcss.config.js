const purgecssConfig = {
  content: ["./pages/**/*.{js,jsx}", "./components/**/*.{js,jsx}"],
  defaultExtractor: (content) => content.match(/[\w-/:]+(?<!:)/g) || [],
  safelist: {
    standard: [
      "html",
      "body",
      "show",
      "collapsing",
      "fade",
      "modal-open",
      "modal-backdrop",
      "modal-static",
      "was-validated",
      "is-invalid",
      "dropdown-menu",
      "dropdown-menu-end",
      "navbar-collapse",
      "btn-close",
    ],
    deep: [/^data-bs-/],
    greedy: [/data-bs-/],
  },
};

module.exports = {
  plugins:
    process.env.NODE_ENV === "production"
      ? [["@fullhuman/postcss-purgecss", purgecssConfig]]
      : [],
};
