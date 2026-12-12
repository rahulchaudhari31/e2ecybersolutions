import { useEffect, useRef, useState } from "react";
import { MessageCircle, Mic, MicOff, Send, Volume2, VolumeX, X } from "lucide-react";
import styles from "./ChatWidget.module.css";

const WELCOME =
  "Hi! I'm the e2e Cyber Solutions assistant. Ask me about our services, process or how to get in touch.";
const SUGGESTIONS = [
  "What services do you offer?",
  "How does your process work?",
  "How can I get a quote?",
];
const MAX_CHARS = 500;

function getSpeechRecognition() {
  if (typeof window === "undefined") return null;
  return window.SpeechRecognition || window.webkitSpeechRecognition || null;
}

function pickVoice(text = "") {
  const synth = window.speechSynthesis;
  const voices = synth?.getVoices?.() || [];
  if (!voices.length) return null;
  const wantsHindi = /[\u0900-\u097F]/.test(text);
  const navLang = (navigator.language || "en-IN").toLowerCase();
  const preferredLang = wantsHindi ? "hi-in" : navLang;
  const base = preferredLang.split("-")[0];

  const score = (v) => {
    const name = (v.name || "").toLowerCase();
    const vLang = (v.lang || "").toLowerCase();
    let s = 0;
    if (vLang === preferredLang) s += 8;
    else if (vLang.startsWith(base)) s += 5;
    else if (!wantsHindi && vLang.startsWith("en")) s += 2;

    if (wantsHindi) {
      if (vLang.startsWith("hi")) s += 6;
      if (/natural|online|neural/.test(name)) s += 8;
      if (/swara|madhur|google हिन्दी|hindi/.test(name)) s += 8;
      if (/microsoft/.test(name) && vLang.startsWith("hi")) s += 4;
      if (/google/.test(name) && vLang.startsWith("hi")) s += 4;
      if (/lekha|hema|rishi|sangeeta/.test(name)) s += 2;
      if (v.localService === true) s += 4;
    } else {
      if (/natural|online|neural/.test(name)) s += 6;
      if (/google us english|google uk english female|microsoft (aria|jenny|guy|sonia|ana|sara|neerja|prabhat)/.test(name)) s += 5;
      if (/google|microsoft/.test(name)) s += 2;
      if (v.localService === false) s += 1;
    }
    return s;
  };

  const sorted = [...voices].sort((a, b) => score(b) - score(a));
  const best = sorted[0] || voices[0] || null;
  // Never hand Devanagari text to a non-Hindi voice — on phones that forces
  // the text to be read aloud in a completely different language. Instead
  // return null so the OS Hindi engine is selected via utterance.lang.
  if (wantsHindi && best && !(best.lang || "").toLowerCase().startsWith("hi")) {
    return null;
  }
  return best;
}

function cleanForSpeech(text) {
  return String(text || "")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/https?:\/\/\S+/gi, "")
    .replace(/[*_`#>~]/g, " ")
    .replace(/^\s*[-•]\s+/gm, " ")
    .replace(/।।/g, "।")
    .replace(/\p{Extended_Pictographic}/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function chunkForSpeech(text, maxLength) {
  const sentences = text.match(/[^.!?।]+[.!?।]*/g) || [text];
  const pieces = [];
  for (const raw of sentences) {
    const sentence = raw.trim();
    if (!sentence) continue;
    if (sentence.length <= maxLength) {
      pieces.push(sentence);
      continue;
    }
    let buffer = "";
    for (const word of sentence.split(/\s+/)) {
      if (!buffer) {
        buffer = word;
      } else if ((buffer + " " + word).length <= maxLength) {
        buffer += ` ${word}`;
      } else {
        pieces.push(buffer);
        buffer = word;
      }
    }
    if (buffer) pieces.push(buffer);
  }
  const chunks = [];
  let current = "";
  for (const piece of pieces) {
    if (!current) {
      current = piece;
    } else if ((current + " " + piece).length <= maxLength) {
      current += ` ${piece}`;
    } else {
      chunks.push(current);
      current = piece;
    }
  }
  if (current) chunks.push(current);
  return chunks.filter(Boolean);
}

function isMobileDevice() {
  if (typeof navigator === "undefined") return false;
  const ua = navigator.userAgent || "";
  if (/android|iphone|ipad|ipod|iemobile|opera mini|mobile/i.test(ua)) return true;
  return /Macintosh/.test(ua) && (navigator.maxTouchPoints || 0) > 1;
}

function buildUtterance(chunk, voice, fallbackLang, isHindi) {
  const utter = new SpeechSynthesisUtterance(chunk);
  if (voice) {
    utter.voice = voice;
    utter.lang = voice.lang || fallbackLang;
  } else {
    utter.lang = fallbackLang;
  }
  utter.rate = isHindi ? 0.94 : 0.98;
  utter.pitch = 1;
  utter.volume = 1;
  return utter;
}

function waitForVoices(callback, predicate) {
  if (typeof window === "undefined" || !("speechSynthesis" in window)) {
    callback([]);
    return;
  }
  const synth = window.speechSynthesis;
  const readVoices = () => {
    try {
      return synth.getVoices() || [];
    } catch {
      return [];
    }
  };
  const isReady = (voices) => (predicate ? voices.some(predicate) : voices.length > 0);
  if (isReady(readVoices())) {
    callback(readVoices());
    return;
  }
  let settled = false;
  let poll = 0;
  let timeout = 0;
  function finish() {
    if (settled) return;
    settled = true;
    synth.removeEventListener?.("voiceschanged", onChange);
    if (poll) window.clearInterval(poll);
    if (timeout) window.clearTimeout(timeout);
    callback(readVoices());
  }
  function onChange() {
    if (isReady(readVoices())) finish();
  }
  synth.addEventListener?.("voiceschanged", onChange);
  poll = window.setInterval(() => {
    if (isReady(readVoices())) finish();
  }, 100);
  timeout = window.setTimeout(finish, 2000);
}

export default function ChatWidget() {
  const [open, setOpen] = useState(false);
  const [messages, setMessages] = useState([{ role: "model", text: WELCOME }]);
  const [input, setInput] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [showSuggestions, setShowSuggestions] = useState(true);
  const [listening, setListening] = useState(false);
  const [speakReplies, setSpeakReplies] = useState(false);
  const listRef = useRef(null);
  const inputRef = useRef(null);
  const recognitionRef = useRef(null);
  const messagesRef = useRef(messages);
  const loadingRef = useRef(false);
  const voiceRef = useRef(null);
  const listenFinishRef = useRef(null);
  const silenceTimerRef = useRef(null);
  const speakTokenRef = useRef(0);
  const speakTimerRef = useRef(null);
  const resumeTimerRef = useRef(null);
  const utterancesRef = useRef([]);
  const voiceSupported = Boolean(getSpeechRecognition());
  const ttsSupported = typeof window !== "undefined" && "speechSynthesis" in window;

  useEffect(() => {
    messagesRef.current = messages;
  }, [messages]);

  useEffect(() => {
    loadingRef.current = loading;
  }, [loading]);

  useEffect(() => {
    if (listRef.current) {
      listRef.current.scrollTop = listRef.current.scrollHeight;
    }
  }, [messages, loading, open]);

  useEffect(() => {
    if (open) {
      const t = setTimeout(() => inputRef.current?.focus(), 50);
      return () => clearTimeout(t);
    }
    return undefined;
  }, [open]);

  useEffect(() => {
    if (!open) return undefined;
    const onKey = (e) => {
      if (e.key === "Escape") setOpen(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open]);

  useEffect(() => {
    if (!ttsSupported) return undefined;
    const load = () => {
      voiceRef.current = pickVoice("");
    };
    load();
    window.speechSynthesis.addEventListener?.("voiceschanged", load);
    return () => {
      window.speechSynthesis.removeEventListener?.("voiceschanged", load);
      speakTokenRef.current += 1;
      if (speakTimerRef.current) window.clearTimeout(speakTimerRef.current);
      if (resumeTimerRef.current) window.clearInterval(resumeTimerRef.current);
      utterancesRef.current = [];
      try {
        recognitionRef.current?.stop();
      } catch {
        /* ignore */
      }
      window.speechSynthesis.cancel();
    };
  }, [ttsSupported]);

  const stopSpeechTimers = () => {
    if (speakTimerRef.current) {
      window.clearTimeout(speakTimerRef.current);
      speakTimerRef.current = null;
    }
    if (resumeTimerRef.current) {
      window.clearInterval(resumeTimerRef.current);
      resumeTimerRef.current = null;
    }
  };

  const cancelSpeech = () => {
    speakTokenRef.current += 1;
    stopSpeechTimers();
    utterancesRef.current = [];
    try {
      window.speechSynthesis.cancel();
    } catch {
      /* ignore */
    }
  };

  const unlockSpeech = () => {
    if (!ttsSupported) return;
    try {
      const utter = new SpeechSynthesisUtterance(" ");
      utter.volume = 0;
      utter.lang = "hi-IN";
      window.speechSynthesis.speak(utter);
    } catch {
      /* ignore */
    }
  };

  const speak = (text) => {
    if (!ttsSupported || !text) return;
    const clean = cleanForSpeech(text).slice(0, 1500);
    if (!clean) return;

    const synth = window.speechSynthesis;
    cancelSpeech();
    const token = speakTokenRef.current;

    const mobile = isMobileDevice();
    const isHindi = /[\u0900-\u097F]/.test(clean);
    const fallbackLang = isHindi ? "hi-IN" : navigator.language || "en-IN";
    const chunks = chunkForSpeech(clean, mobile ? 110 : isHindi ? 150 : 220);
    if (!chunks.length) return;

    const keepAlive = () => {
      if (resumeTimerRef.current) return;
      resumeTimerRef.current = window.setInterval(() => {
        if (speakTokenRef.current !== token) {
          stopSpeechTimers();
          return;
        }
        if (synth.speaking && synth.paused) synth.resume();
      }, 4000);
    };

    const start = () => {
      if (speakTokenRef.current !== token) return;
      // For Hindi, only ever use a real Hindi voice; otherwise let the OS pick
      // its Hindi engine via utterance.lang instead of forcing an English voice.
      const voice = isHindi ? pickVoice(clean) : pickVoice(clean) || voiceRef.current;

      // Mobile browsers drop/cut chained utterances and garbage-collect them,
      // so queue every chunk up front and hold a reference to each one.
      if (mobile) {
        speakTimerRef.current = window.setTimeout(() => {
          if (speakTokenRef.current !== token) return;
          chunks.forEach((chunk, i) => {
            const utter = buildUtterance(chunk, voice, fallbackLang, isHindi);
            if (i === chunks.length - 1) {
              utter.onend = () => {
                if (speakTokenRef.current === token) stopSpeechTimers();
              };
              utter.onerror = () => {
                if (speakTokenRef.current === token) stopSpeechTimers();
              };
            }
            utterancesRef.current.push(utter);
            synth.speak(utter);
          });
          keepAlive();
        }, 80);
        return;
      }

      let index = 0;
      const speakNext = () => {
        if (speakTokenRef.current !== token || index >= chunks.length) {
          if (speakTokenRef.current === token) {
            stopSpeechTimers();
          }
          return;
        }
        try {
          const chunk = chunks[index];
          index += 1;
          const utter = buildUtterance(chunk, voice, fallbackLang, isHindi);
          utter.onend = () => {
            if (speakTokenRef.current === token) speakNext();
          };
          utter.onerror = () => {
            if (speakTokenRef.current === token) speakNext();
          };
          utterancesRef.current.push(utter);
          synth.speak(utter);
          keepAlive();
        } catch {
          if (speakTokenRef.current === token) speakNext();
        }
      };

      // Chrome drops speech if speak() runs in the same tick as cancel().
      speakTimerRef.current = window.setTimeout(speakNext, 120);
    };

    const hindiVoiceReady = (v) => (v.lang || "").toLowerCase().startsWith("hi");
    waitForVoices(start, isHindi ? hindiVoiceReady : null);
  };

  const sendMessage = async (text) => {
    const trimmed = (text || "").trim();
    if (!trimmed || loadingRef.current) return;
    if (trimmed.length > MAX_CHARS) {
      setError(`Please keep messages under ${MAX_CHARS} characters.`);
      return;
    }

    const userMsg = { role: "user", text: trimmed };
    const nextMessages = [...messagesRef.current, userMsg];
    messagesRef.current = nextMessages;
    setMessages(nextMessages);
    setInput("");
    setError("");
    setShowSuggestions(false);
    setLoading(true);
    loadingRef.current = true;

    try {
      const history = nextMessages
        .filter((m) => !(m.role === "model" && m.text === WELCOME))
        .slice(-20)
        .map((m) => ({ role: m.role, text: m.text }));

      const res = await fetch("/api/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ messages: history }),
      });

      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(data.error || "Something went wrong. Please try again.");
      }

      const reply = data.reply || "Sorry, I couldn't reply.";
      setMessages((prev) => {
        const next = [...prev, { role: "model", text: reply }];
        messagesRef.current = next;
        return next;
      });
      if (speakReplies) speak(reply);
    } catch (err) {
      setError(err.message || "Unable to reach the assistant. Please try again.");
    } finally {
      setLoading(false);
      loadingRef.current = false;
    }
  };

  const stopListening = ({ send = false } = {}) => {
    const finish = listenFinishRef.current;
    listenFinishRef.current = null;
    if (silenceTimerRef.current) {
      window.clearTimeout(silenceTimerRef.current);
      silenceTimerRef.current = null;
    }
    if (send && finish) {
      finish();
      return;
    }
    const rec = recognitionRef.current;
    recognitionRef.current = null;
    try {
      rec?.stop();
    } catch {
      /* ignore */
    }
    setListening(false);
  };

  const startListening = () => {
    const SR = getSpeechRecognition();
    if (!SR) {
      setError("Voice input is not supported in this browser.");
      return;
    }
    if (loadingRef.current) return;
    setError("");
    try {
      window.speechSynthesis?.cancel();
    } catch {
      /* ignore */
    }

    const recognition = new SR();
    recognition.lang = navigator.language || "en-US";
    recognition.interimResults = true;
    recognition.continuous = true;
    recognition.maxAlternatives = 1;

    let finalText = "";
    let latestText = "";
    let sent = false;

    const clearSilence = () => {
      if (silenceTimerRef.current) {
        window.clearTimeout(silenceTimerRef.current);
        silenceTimerRef.current = null;
      }
    };
    const finishAndSend = () => {
      if (sent) return;
      const text = (latestText || finalText || inputRef.current?.value || "").trim();
      clearSilence();
      recognitionRef.current = null;
      listenFinishRef.current = null;
      try {
        recognition.stop();
      } catch {
        /* ignore */
      }
      setListening(false);
      if (text) {
        sent = true;
        sendMessage(text);
      }
    };
    listenFinishRef.current = finishAndSend;
    const scheduleFinish = () => {
      clearSilence();
      silenceTimerRef.current = window.setTimeout(finishAndSend, 2200);
    };

    recognition.onresult = (event) => {
      let interim = "";
      for (let i = event.resultIndex; i < event.results.length; i += 1) {
        const chunk = event.results[i][0].transcript || "";
        if (event.results[i].isFinal) finalText += `${chunk} `;
        else interim += chunk;
      }
      latestText = `${finalText} ${interim}`.trim().slice(0, MAX_CHARS);
      setInput(latestText);
      if (latestText) scheduleFinish();
    };
    recognition.onerror = (event) => {
      clearSilence();
      listenFinishRef.current = null;
      recognitionRef.current = null;
      setListening(false);
      if (event.error === "not-allowed" || event.error === "service-not-allowed") {
        setError("Microphone access was blocked. Please allow mic access and try again.");
      } else if (event.error === "no-speech") {
        const text = (latestText || finalText || "").trim();
        if (text && !sent) {
          sent = true;
          sendMessage(text);
        } else {
          setError("I didn't catch that. Please try speaking again.");
        }
      } else if (event.error !== "aborted") {
        setError("Voice input couldn't hear you clearly. Please try again.");
      }
    };
    recognition.onend = () => {
      if (recognitionRef.current === recognition && !sent) {
        try {
          recognition.start();
          return;
        } catch {
          /* fall through */
        }
      }
      clearSilence();
      if (recognitionRef.current === recognition) {
        recognitionRef.current = null;
        listenFinishRef.current = null;
        setListening(false);
        if (!sent) {
          const text = (latestText || finalText).trim();
          if (text && !loadingRef.current) {
            sent = true;
            sendMessage(text);
          }
        }
      }
    };

    recognitionRef.current = recognition;
    setListening(true);
    try {
      recognition.start();
    } catch {
      recognitionRef.current = null;
      listenFinishRef.current = null;
      setListening(false);
      setError("Could not start voice input. Please try again.");
    }
  };

  const toggleListening = () => {
    if (listening) stopListening({ send: true });
    else startListening();
  };

  const onSubmit = (e) => {
    e.preventDefault();
    sendMessage(input);
  };

  const onKeyDown = (e) => {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      sendMessage(input);
    }
  };

  return (
    <div className={styles.root}>
      {open && (
        <div
          className={styles.panel}
          id="e2e-chat-panel"
          role="dialog"
          aria-label="e2e Cyber Solutions chat assistant"
          aria-modal="false"
        >
          <div className={styles.header}>
            <div className={styles.headerInfo}>
              <span className={styles.headerDot} aria-hidden="true" />
              <div>
                <p className={styles.headerTitle}>e2e Cyber Solutions</p>
                <p className={styles.headerSub}>Virtual assistant</p>
              </div>
            </div>
            <div className={styles.headerActions}>
              {ttsSupported && (
                <button
                  type="button"
                  className={`${styles.iconBtn} ${speakReplies ? styles.iconBtnActive : ""}`}
                  onClick={() => {
                    if (speakReplies) {
                      cancelSpeech();
                      setSpeakReplies(false);
                    } else {
                      unlockSpeech();
                      setSpeakReplies(true);
                    }
                  }}
                  aria-label={speakReplies ? "Turn off voice replies" : "Turn on voice replies"}
                  aria-pressed={speakReplies}
                  title={speakReplies ? "Voice replies on" : "Voice replies off"}
                >
                  {speakReplies ? <Volume2 size={16} /> : <VolumeX size={16} />}
                </button>
              )}
              <button
                type="button"
                className={styles.closeBtn}
                onClick={() => setOpen(false)}
                aria-label="Close chat"
              >
                <X size={18} />
              </button>
            </div>
          </div>

          <div className={styles.messages} ref={listRef} aria-live="polite">
            {messages.map((m, i) => (
              <div
                key={i}
                className={`${styles.msg} ${m.role === "user" ? styles.user : styles.bot}`}
              >
                <div className={styles.bubble}>
                  <span>{m.text}</span>
                  {m.role === "model" && ttsSupported && (
                    <button
                      type="button"
                      className={styles.readBtn}
                      onClick={() => speak(m.text)}
                      aria-label="Read this message aloud"
                      title="Read aloud"
                    >
                      <Volume2 size={13} />
                    </button>
                  )}
                </div>
              </div>
            ))}

            {loading && (
              <div className={`${styles.msg} ${styles.bot}`}>
                <div className={`${styles.bubble} ${styles.typing}`} aria-label="Assistant is typing">
                  <span />
                  <span />
                  <span />
                </div>
              </div>
            )}

            {showSuggestions && !loading && (
              <div className={styles.suggestions}>
                {SUGGESTIONS.map((s) => (
                  <button key={s} type="button" className={styles.chip} onClick={() => sendMessage(s)}>
                    {s}
                  </button>
                ))}
              </div>
            )}
          </div>

          {error && (
            <p className={styles.error} role="alert">
              {error}
            </p>
          )}

          <form className={styles.inputRow} onSubmit={onSubmit}>
            <label className={styles.srOnly} htmlFor="e2e-chat-input">
              Message
            </label>
            <input
              id="e2e-chat-input"
              ref={inputRef}
              className={styles.input}
              type="text"
              placeholder={listening ? "Listening..." : "Type your message..."}
              value={input}
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={onKeyDown}
              maxLength={MAX_CHARS}
              disabled={loading}
              autoComplete="off"
            />
            {voiceSupported && (
              <button
                type="button"
                className={`${styles.micBtn} ${listening ? styles.micActive : ""}`}
                onClick={toggleListening}
                disabled={loading}
                aria-label={listening ? "Stop and send voice message" : "Start voice input"}
                aria-pressed={listening}
                title={listening ? "Stop & send" : "Voice input"}
              >
                {listening ? <MicOff size={18} /> : <Mic size={18} />}
              </button>
            )}
            <button
              type="submit"
              className={styles.sendBtn}
              disabled={loading || !input.trim()}
              aria-label="Send message"
            >
              <Send size={18} />
            </button>
          </form>
        </div>
      )}

      <button
        type="button"
        className={styles.fab}
        onClick={() => setOpen((v) => !v)}
        aria-label={open ? "Close chat assistant" : "Open chat assistant"}
        aria-expanded={open}
        aria-controls="e2e-chat-panel"
      >
        {open ? <X size={24} /> : <MessageCircle size={24} />}
      </button>
    </div>
  );
}
