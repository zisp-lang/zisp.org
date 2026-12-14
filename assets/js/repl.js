(() => {
  const root = document.querySelector("[data-repl]");
  if (!root) return;

  const transcript = root.querySelector("[data-repl-transcript]");
  const input = root.querySelector("[data-repl-input]");
  const shadow = root.querySelector("[data-repl-shadow]");
  const status = root.querySelector("[data-repl-status]");
  const stopButton = root.querySelector("[data-repl-stop]");
  const clearButton = root.querySelector("[data-repl-clear]");
  const forgetButton = root.querySelector("[data-repl-forget]");
  const workerUrl = root.dataset.worker;

  const HISTORY_KEY = "zisp-repl-history";
  const HISTORY_LIMIT = 500;

  let worker = null;
  let ready = false;
  let running = false;
  let history = loadHistory();
  let historyIndex = history.length;
  let draft = "";

  function loadHistory() {
    try {
      const saved = JSON.parse(localStorage.getItem(HISTORY_KEY) || "[]");
      return Array.isArray(saved) ? saved.filter((entry) => typeof entry === "string") : [];
    } catch {
      return [];
    }
  }

  function saveHistory() {
    try {
      localStorage.setItem(HISTORY_KEY, JSON.stringify(history.slice(-HISTORY_LIMIT)));
    } catch {
      // Storage can be full or turned off. History then lasts for this visit only.
    }
  }

  function remember(text) {
    if (history[history.length - 1] !== text) history.push(text);
    if (history.length > HISTORY_LIMIT) history = history.slice(-HISTORY_LIMIT);
    saveHistory();
    historyIndex = history.length;
    draft = "";
  }

  // highlight.js loads after this script, so it is looked up on each use.
  function highlighted(text) {
    const highlighters = window.zispHighlight;
    if (highlighters) return highlighters.lisp(text);
    return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  }

  function append(kind, text) {
    if (text === "") return;
    const line = document.createElement("div");
    line.className = `repl-${kind}`;
    if (kind === "input" || kind === "output") line.innerHTML = highlighted(text);
    else line.textContent = text;
    transcript.appendChild(line);
    transcript.scrollTop = transcript.scrollHeight;
  }

  function setStatus(text) {
    status.textContent = text;
  }

  function setRunning(value) {
    running = value;
    stopButton.disabled = !value;
    root.classList.toggle("is-running", value);
    if (!value) input.focus();
  }

  function startWorker() {
    ready = false;
    setStatus("Loading zisp...");
    worker = new Worker(workerUrl);
    worker.onmessage = (event) => {
      const message = event.data;
      if (message.type === "ready") {
        ready = true;
        setStatus(`zisp ${message.version}, running in your browser`);
        input.focus();
      } else if (message.type === "failed") {
        setStatus(`zisp did not load: ${message.message}`);
      } else if (message.type === "result") {
        for (const entry of message.logged) append("log", entry);
        append(message.ok ? "output" : "error", message.output.replace(/\n$/, ""));
        if (message.restarted) append("note", ";; The session was restarted, so earlier definitions are gone.");
        setRunning(false);
      }
    };
    worker.onerror = (event) => {
      setStatus(`zisp stopped: ${event.message}`);
      setRunning(false);
    };
  }

  function stop() {
    if (!running) return;
    worker.terminate();
    append("note", ";; Stopped. The session was restarted, so earlier definitions are gone.");
    setRunning(false);
    startWorker();
  }

  function submit() {
    const text = input.value;
    if (!ready || running || text.trim() === "") return;
    append("input", text);
    remember(text);
    input.value = "";
    resize();
    setRunning(true);
    worker.postMessage({ text });
  }

  // True when every open paren in `text` is closed, skipping strings,
  // comments, `#| |#` blocks and character literals such as `#\(`.
  function balanced(text) {
    let depth = 0;
    let i = 0;
    while (i < text.length) {
      const ch = text[i];
      if (ch === "\\") {
        i += 2;
      } else if (ch === "#" && text[i + 1] === "\\") {
        i += 3;
      } else if (ch === "#" && text[i + 1] === "|") {
        const end = text.indexOf("|#", i + 2);
        if (end < 0) return false;
        i = end + 2;
      } else if (ch === ";") {
        const end = text.indexOf("\n", i);
        i = end < 0 ? text.length : end + 1;
      } else if (ch === '"') {
        i += 1;
        while (i < text.length && text[i] !== '"') i += text[i] === "\\" ? 2 : 1;
        if (i >= text.length) return false;
        i += 1;
      } else {
        if (ch === "(") depth += 1;
        if (ch === ")") depth -= 1;
        i += 1;
      }
    }
    return depth <= 0;
  }

  function onFirstLine() {
    return input.value.lastIndexOf("\n", input.selectionStart - 1) < 0;
  }

  function onLastLine() {
    return input.value.indexOf("\n", input.selectionEnd) < 0;
  }

  function showHistory(index) {
    if (historyIndex === history.length) draft = input.value;
    historyIndex = index;
    input.value = index === history.length ? draft : history[index];
    resize();
    input.setSelectionRange(input.value.length, input.value.length);
  }

  function resize() {
    // A trailing newline adds a line to the textarea but not to the copy behind it.
    shadow.innerHTML = highlighted(input.value.endsWith("\n") ? `${input.value} ` : input.value);
    input.style.height = "auto";
    input.style.height = `${input.scrollHeight}px`;
  }

  input.addEventListener("keydown", (event) => {
    if (event.key === "Enter" && !event.shiftKey) {
      if (event.ctrlKey || event.metaKey || balanced(input.value)) {
        event.preventDefault();
        submit();
      }
    } else if (event.key === "ArrowUp" && onFirstLine() && historyIndex > 0) {
      event.preventDefault();
      showHistory(historyIndex - 1);
    } else if (event.key === "ArrowDown" && onLastLine() && historyIndex < history.length) {
      event.preventDefault();
      showHistory(historyIndex + 1);
    } else if (event.key === "Tab" && !event.shiftKey) {
      event.preventDefault();
      input.setRangeText("  ", input.selectionStart, input.selectionEnd, "end");
      resize();
    } else if (event.key === "l" && event.ctrlKey) {
      event.preventDefault();
      transcript.textContent = "";
    } else if (event.key === "c" && event.ctrlKey && running) {
      event.preventDefault();
      stop();
    }
  });
  input.addEventListener("input", resize);

  stopButton.addEventListener("click", stop);
  clearButton.addEventListener("click", () => {
    transcript.textContent = "";
    input.focus();
  });
  forgetButton.addEventListener("click", () => {
    history = [];
    historyIndex = 0;
    draft = "";
    saveHistory();
    append("note", ";; History cleared.");
    input.focus();
  });

  for (const example of root.querySelectorAll("[data-repl-example]")) {
    example.addEventListener("click", () => {
      input.value = example.dataset.replExample;
      resize();
      input.focus();
      input.setSelectionRange(input.value.length, input.value.length);
    });
  }

  transcript.addEventListener("click", () => {
    if (!window.getSelection().toString()) input.focus();
  });

  startWorker();
})();
