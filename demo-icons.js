(function installDemoIcons() {
  "use strict";

  // The demo only needs stable SVG geometry; loading an icon library from a CDN
  // made the regression page dependent on the network and changed measurements
  // when the remote package changed.
  window.lucide = {
    createIcons() {
      document.querySelectorAll("[data-lucide]").forEach((placeholder) => {
        const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
        for (const attribute of placeholder.attributes) {
          if (attribute.name !== "data-lucide") svg.setAttribute(attribute.name, attribute.value);
        }
        svg.setAttribute("data-lucide", placeholder.getAttribute("data-lucide"));
        svg.setAttribute("viewBox", "0 0 24 24");
        svg.setAttribute("fill", "none");
        svg.setAttribute("stroke", "currentColor");
        svg.setAttribute("stroke-width", "2");
        svg.setAttribute("aria-hidden", "true");
        if (!svg.style.width) svg.style.width = "24px";
        if (!svg.style.height) svg.style.height = "24px";

        const circle = document.createElementNS("http://www.w3.org/2000/svg", "circle");
        circle.setAttribute("cx", "12");
        circle.setAttribute("cy", "12");
        circle.setAttribute("r", "8");
        svg.appendChild(circle);
        placeholder.replaceWith(svg);
      });
    },
  };
})();
