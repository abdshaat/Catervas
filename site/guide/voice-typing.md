---
title: "Voice typing: speak to an agent"
description: How to speak to an agent instead of typing, and which speech recognition Catervas uses.
---

# Voice typing

You can speak to any agent instead of typing.

## How to use it

1. Press the microphone beside **Send**, or press `Ctrl+Shift+Space`.
2. Speak. The words appear in the message box as you talk.
3. Press the microphone again to stop.
4. Check the words, then press **Send**. To delete the words instead, press Escape.

Catervas sends nothing to the agent until you press **Send**.

## Which speech recognition is used

By default, your browser's own speech recognition writes the words. It needs no key and no settings. It works in Chrome, Edge and Safari, but not in Firefox. The browser sends your voice to its maker, and the maker recognises the speech. The maker is Google, Microsoft or Apple, for example. The first time that you press the microphone in a browser, Catervas tells you this. Press **Start speaking** to continue, or **Choose another service**.

For better accuracy, choose a speech service in **Voice typing**. To find it, open **Settings** in the sidebar, then **Voice typing** under **Catervas**:

| Service | What you need | Where your voice goes |
| --- | --- | --- |
| Your browser (default) | Nothing | To the browser's maker |
| OpenAI | Your own OpenAI key | To OpenAI |
| Groq | Your own Groq key | To Groq |
| A Whisper server on your computer | A running Whisper server | Nowhere: it stays on your computer |

The speech service can also run on another computer. Then its address must begin with `https://`, so that your voice and your key are encrypted on the way. An address that begins with `http://` works only for this computer.
