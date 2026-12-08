import { defineConfig } from "wxt";

export default defineConfig({
  manifest: {
    name: "DumpChat",
    description:
      "Export AI chat conversations on any site to Markdown by learning its copy buttons in 2 clicks",
    permissions: ["activeTab", "scripting", "storage"],
  },
});
