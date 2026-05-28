# Gmail Spam Detector

An automated browser extension designed to detect spam emails in Gmail in real-time. The system automatically scans email threads and detailed views, applying clean, premium visual warnings when suspicious content is detected.

The extension evaluates emails using a custom-trained **XGBoost Classification model** (repository: [aakashdandekar/Spam-Email-Detection-Model](https://github.com/aakashdandekar/Spam-Email-Detection-Model)) and communicates with a **FastAPI-based server** (repository: [aakashdandekar/SpamEmailDetector-Extension-API](https://github.com/aakashdandekar/SpamEmailDetector-Extension-API)) to perform classifications.

---

## System Architecture & Data Flow

Below is the Mermaid sequence diagram showing the interactions between the Gmail interface, the content script, the service worker background cache, and the FastAPI machine learning API.

```mermaid
sequenceDiagram
    autonumber
    actor User as User / Gmail DOM
    participant CS as Content Script (content.js)
    participant BG as Service Worker (background.js)
    participant API as FastAPI ML Service

    User->>CS: Mutates/renders email row or detail page
    activate CS
    CS->>CS: Extracts snippet/subject text
    CS->>CS: Generates unique MD5/SHA-like hash (hashText)
    CS->>BG: Sends CHECK_SPAM message (payload: {emailText, emailHash, subject})
    activate BG
    
    BG->>BG: Checks chrome.storage.local cache
    alt Cache Hit (within 24h TTL)
        BG-->>CS: Returns cached prediction & stats
    else Cache Miss
        BG->>API: POST /predict (JSON: {email})
        activate API
        API->>API: Runs TF-IDF Vectorizer & ML Model Classifier
        API-->>BG: Returns prediction {is_spam, confidence}
        deactivate API
        BG->>BG: Caches result in chrome.storage.local
        BG->>BG: Updates statistics (totalScanned, spamDetected)
        BG-->>CS: Returns prediction & stats
    end
    deactivate BG
    
    alt is_spam is true
        CS->>User: Highlights row (.spam-detector-row-flagged)
        CS->>User: Injects Warning Badge & Confidence Tooltip
        CS->>User: Displays Toast alert ("Detected spam email")
    end
    deactivate CS
```

---

## Repository Structure

The codebase structure is as follows:

*   **[parent/](file:///home/aakashdandekar/Projects/EmailSpamDetector/parent)**: The Chrome extension codebase (Manifest V3).
    *   **[manifest.json](file:///home/aakashdandekar/Projects/EmailSpamDetector/parent/manifest.json)**: Extension configuration, permissions (`storage`), content script matching rules (`mail.google.com`).
    *   **[content.js](file:///home/aakashdandekar/Projects/EmailSpamDetector/parent/content.js)**: Runs inside Gmail; observes page transitions via `MutationObserver`, extracts content, and highlights spam rows.
    *   **[content.css](file:///home/aakashdandekar/Projects/EmailSpamDetector/parent/content.css)**: Styles for visual flags, warning badges, banners, and toast notifications.
    *   **[background.js](file:///home/aakashdandekar/Projects/EmailSpamDetector/parent/background.js)**: Background service worker handling asynchronous API requests, storage/caching (24-hour TTL), and statistics.
    *   **[popup/](file:///home/aakashdandekar/Projects/EmailSpamDetector/parent/popup)**: The dashboard interface accessed by clicking the extension icon.
        *   **[popup.html](file:///home/aakashdandekar/Projects/EmailSpamDetector/parent/popup/popup.html)**: Structure for the popup dashboard.
        *   **[popup.css](file:///home/aakashdandekar/Projects/EmailSpamDetector/parent/popup/popup.css)**: Modern visual style featuring glassmorphism, responsive elements, and red warning accent colors.
        *   **[popup.js](file:///home/aakashdandekar/Projects/EmailSpamDetector/parent/popup/popup.js)**: Controller to pull stats from background storage and render details.

---

## Features & UI Indicators

1.  **Automated Background Scanning**: Monitors newly loaded threads automatically without interrupting normal email browsing.
2.  **Row Flagging & Warning Badges**: Spam rows receive a solid red left-border indicator, red tint background gradient, and a custom badge detailing the model's confidence rating.
3.  **Detail Warning Banner**: Displays an informative red warning panel above emails flagged as spam within the reading panel.
4.  **Local Smart Caching**: Minimizes API requests and ensures high speed by caching predictions locally for 24 hours.
5.  **Analytics Popup Dashboard**: Track real-time protection statistics including total emails scanned and recent spam lists.

---

## Getting Started

To run and load the extension in Google Chrome:

1.  Open Chrome and navigate to `chrome://extensions/`.
2.  Toggle **Developer mode** in the top-right corner.
3.  Click **Load unpacked** in the top-left corner.
4.  Select the **`parent/`** directory.
5.  Open [Gmail](https://mail.google.com/) to see the spam protection in action!

> [!NOTE]
> The extension is configured to use the live deployed API URL at `https://spamemaildetector-extension-api.onrender.com` by default (sourced from the companion [FastAPI Server repository](https://github.com/aakashdandekar/SpamEmailDetector-Extension-API)). You can update `API_URL` in [background.js](file:///home/aakashdandekar/Projects/EmailSpamDetector/parent/background.js#L12) to point to your own custom or local backend instance.

---

## License

This project is licensed under the Apache 2.0 License.
