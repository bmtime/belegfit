import type { MetadataRoute } from "next";

export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "Belegfit",
    short_name: "Belegfit",
    description: "Checks a job ad against your CV, with evidence for every match.",
    start_url: "/",
    display: "standalone",
    background_color: "#f6f6f3",
    theme_color: "#1f4fd1",
    // Lets Belegfit appear in Android's share menu once installed.
    share_target: { action: "/", method: "GET", params: { title: "title", text: "text", url: "url" } },
    icons: [
      { src: "/icon-192.png", sizes: "192x192", type: "image/png" },
      { src: "/icon-512.png", sizes: "512x512", type: "image/png" },
      { src: "/icon-maskable-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
    ],
  };
}
