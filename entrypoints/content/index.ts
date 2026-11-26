import { collectHNComments } from "@@/util/collect-comments"
import { isHackerNewsSubmissionUrl } from "@@/util/get-comments"
import { watchSummarizerVisibility } from "./ui"

export default defineContentScript({
  matches: ["https://news.ycombinator.com/*"],
  main(ctx) {
    console.log("HackerNews Summarize Comments loaded")

    browser.runtime.onMessage.addListener((message, _sender, sendResponse) => {
      if (message?.action !== "getComments") {
        return false
      }

      async function readComments() {
        try {
          const collected = await collectHNComments({
            withContext: message?.withContext === true,
            previewOnly: message?.previewOnly === true,
          })

          sendResponse({ success: true, ...collected })
        } catch (error) {
          sendResponse({ success: false, error: error instanceof Error ? error.message : String(error) })
        }
      }
      void readComments()

      return true
    })

    if (isHackerNewsSubmissionUrl(location.href)) {
      void watchSummarizerVisibility(ctx).catch(error => {
        console.warn("Failed to load the in-page summarizer setting.", error)
      })
    }
  },
})
