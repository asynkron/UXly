// Fixed public pages for the opt-in visual model field test. A varied sample, not a traffic ranking.
export const groups = {
  search: [
    "www.google.com/", "www.bing.com/", "duckduckgo.com/", "www.wikipedia.org/", "www.ecosia.org/",
    "search.brave.com/", "www.startpage.com/", "www.yahoo.com/", "www.wolframalpha.com/", "www.dictionary.com/",
  ],
  news: [
    "www.bbc.com/news", "edition.cnn.com/", "www.theguardian.com/international", "www.nytimes.com/",
    "www.reuters.com/", "apnews.com/", "www.aljazeera.com/", "www.npr.org/", "www.wired.com/", "www.theverge.com/",
  ],
  sweden: [
    "www.svt.se/nyheter/", "sverigesradio.se/", "www.aftonbladet.se/", "www.expressen.se/", "www.dn.se/",
    "www.svtplay.se/", "www.1177.se/", "www.skatteverket.se/", "www.smhi.se/", "www.blocket.se/",
  ],
  shops: [
    "www.amazon.com/", "www.ebay.com/", "www.etsy.com/", "www.ikea.com/se/sv/", "www.nike.com/se/",
    "www.apple.com/se/shop/buy-mac", "www.zalando.se/", "www.adidas.com/us", "www.hm.com/", "www.samsung.com/se/",
  ],
  travel: [
    "www.booking.com/", "www.airbnb.com/", "www.tripadvisor.com/", "www.skyscanner.se/", "www.sj.se/",
    "www.expedia.com/", "www.uber.com/", "www.openstreetmap.org/", "www.google.com/maps", "www.kayak.com/",
  ],
  social: [
    "www.youtube.com/", "www.reddit.com/", "www.instagram.com/", "www.tiktok.com/", "www.facebook.com/",
    "www.linkedin.com/", "www.pinterest.com/", "bsky.app/", "discord.com/", "www.tumblr.com/",
  ],
  media: [
    "www.netflix.com/", "open.spotify.com/", "www.twitch.tv/", "soundcloud.com/", "www.imdb.com/",
    "vimeo.com/", "www.flickr.com/", "unsplash.com/", "www.pexels.com/", "store.steampowered.com/",
  ],
  apps: [
    "www.notion.com/", "trello.com/", "www.dropbox.com/plans", "www.figma.com/pricing/", "www.canva.com/",
    "slack.com/", "zoom.us/", "www.microsoft.com/en-us/microsoft-365", "www.adobe.com/", "www.atlassian.com/software/jira",
  ],
  community: [
    "github.com/trending", "gitlab.com/explore/projects", "stackoverflow.com/questions", "news.ycombinator.com/",
    "dev.to/", "www.producthunt.com/", "www.kickstarter.com/", "www.goodreads.com/", "medium.com/", "www.quora.com/",
  ],
  docs: [
    "developer.mozilla.org/en-US/docs/Web/CSS", "docs.python.org/3/tutorial/", "learn.microsoft.com/en-us/dotnet/",
    "docs.docker.com/get-started/", "vuejs.org/guide/introduction.html", "tailwindcss.com/docs/installation/using-vite",
    "nextjs.org/docs", "www.typescriptlang.org/docs/handbook/intro.html", "support.google.com/chrome/", "www.w3schools.com/html/",
  ],
  services: [
    "www.paypal.com/", "stripe.com/pricing", "wise.com/", "www.klarna.com/se/", "www.shopify.com/pricing",
    "www.cloudflare.com/", "vercel.com/pricing", "www.salesforce.com/", "www.hubspot.com/", "mailchimp.com/",
  ],
  learning: [
    "en.wikipedia.org/wiki/Stockholm", "www.khanacademy.org/", "www.coursera.org/", "www.duolingo.com/",
    "www.britannica.com/", "www.nasa.gov/", "www.gov.uk/", "www.who.int/", "www.un.org/en/", "www.mozilla.org/en-US/firefox/",
  ],
  tools: [
    "excalidraw.com/", "www.photopea.com/", "www.desmos.com/calculator", "www.geogebra.org/graphing", "www.deepl.com/translator",
    "translate.google.com/", "www.speedtest.net/", "www.timeanddate.com/worldclock/", "www.windy.com/", "openlibrary.org/",
  ],
  reference: [
    "react.dev/learn", "docs.github.com/en/get-started/using-github/hello-world", "getbootstrap.com/docs/5.3/components/buttons/",
    "angular.dev/guide/components", "svelte.dev/docs/svelte/overview", "docs.aws.amazon.com/AmazonS3/latest/userguide/Welcome.html",
    "go.dev/doc/tutorial/getting-started", "kubernetes.io/docs/concepts/overview/", "developer.apple.com/documentation/swift/",
    "doc.rust-lang.org/book/ch01-00-getting-started.html",
  ],
};

export const sites = new Map();
for (const [group, pages] of Object.entries(groups)) {
  for (const address of pages) {
    const url = new URL("https://" + address);
    const id = url.pathname === "/maps" ? "maps" : url.hostname.replace(/^www\./, "").replace(/\.[^.]+$/, "").replaceAll(".", "-");
    if (sites.has(id)) throw new Error("Duplicate site ID " + id);
    sites.set(id, { group, url: url.href });
  }
}

// Standalone examples and component documentation for the separate framework suite.
export const frameworkSites = new Map(Object.entries({
  "shadcn-dashboard": "ui.shadcn.com/view/new-york-v4/dashboard-01",
  "shadcn-inbox": "ui.shadcn.com/view/new-york-v4/sidebar-09",
  "shadcn-tasks": "ui.shadcn.com/examples/tasks",
  "shadcn-login": "ui.shadcn.com/view/new-york-v4/login-01",
  "shadcn-sidebar": "ui.shadcn.com/view/new-york-v4/sidebar-07",
  "tailwind": "tailwindcss.com/docs/hover-focus-and-other-states",
  "tailwind-admin": "tailadmin.com/",
  "daisyui": "daisyui.com/components/stat/",
  "flowbite": "flowbite-admin-dashboard.vercel.app/",
  "flowbite-users": "flowbite-admin-dashboard.vercel.app/crud/users/",
  "bootstrap": "getbootstrap.com/docs/5.3/examples/dashboard/",
  "tabler": "preview.tabler.io/",
  "mantine": "mantine.dev/core/card/",
  "radix": "www.radix-ui.com/themes/playground",
  "mui": "mui.com/material-ui/react-card/",
  "shadcn-menu": "ui.shadcn.com/view/new-york-v4/sidebar-01",
  "shadcn-signin": "ui.shadcn.com/view/new-york-v4/login-03",
  "daisyui-table": "daisyui.com/components/table/",
  "flowbite-products": "flowbite-admin-dashboard.vercel.app/crud/products/",
  "bootstrap-checkout": "getbootstrap.com/docs/5.3/examples/checkout/",
  "ant-design": "ant.design/components/table/",
  "primevue": "primevue.org/datatable/",
  "mantine-layout": "mantine.dev/core/app-shell/",
  "vuetify": "vuetifyjs.com/en/components/data-tables/basics/",
  "chakra": "chakra-ui.com/docs/components/table",
}).map(([id, path]) => [id, { url: "https://" + path, group: "frameworks" }]));
