// edupy-pyodide.js
// Lazy-loaded CPython (Pyodide WebAssembly) runtime manager for EduPy.
// Captures stdout/stderr, bridges Python `turtle` to EduPyTurtle canvas, and runs auto-graded challenges.

(function (globalScope) {
  "use strict";

  const PYODIDE_VERSION = "0.27.8";
  const PYODIDE_INDEX_URL = `https://cdn.jsdelivr.net/pyodide/v${PYODIDE_VERSION}/full/`;
  const PYODIDE_SCRIPT_URL = `${PYODIDE_INDEX_URL}pyodide.js`;

  let pyodideInstance = null;
  let pyodideLoadPromise = null;
  let currentStatus = "idle"; // idle | loading | ready | error
  const statusListeners = new Set();

  function setStatus(nextStatus, detail = "") {
    currentStatus = nextStatus;
    for (const fn of statusListeners) {
      try {
        fn({ status: nextStatus, detail });
      } catch (_) {}
    }
  }

  function onStatusChange(fn) {
    statusListeners.add(fn);
    return () => statusListeners.delete(fn);
  }

  function loadExternalScript(src) {
    return new Promise((resolve, reject) => {
      if (typeof globalScope.loadPyodide === "function") {
        resolve();
        return;
      }
      const existing = document.querySelector(`script[src="${src}"]`);
      if (existing) {
        existing.addEventListener("load", () => resolve(), { once: true });
        existing.addEventListener("error", () => reject(new Error("Failed to load Pyodide script")), { once: true });
        return;
      }
      const s = document.createElement("script");
      s.src = src;
      s.async = true;
      s.crossOrigin = "anonymous";
      s.onload = () => resolve();
      s.onerror = () => reject(new Error("Network error while downloading Pyodide runtime"));
      document.head.appendChild(s);
    });
  }

  async function ensurePyodide() {
    if (pyodideInstance) {
      return pyodideInstance;
    }
    if (pyodideLoadPromise) {
      return pyodideLoadPromise;
    }

    setStatus("loading", "Downloading CPython WebAssembly...");
    pyodideLoadPromise = (async () => {
      try {
        await loadExternalScript(PYODIDE_SCRIPT_URL);
        if (typeof globalScope.loadPyodide !== "function") {
          throw new Error("Pyodide loader not initialized.");
        }
        setStatus("loading", "Initializing Python standard library...");
        const py = await globalScope.loadPyodide({ indexURL: PYODIDE_INDEX_URL });

        // Install pure-Python turtle shim into Pyodide working directory
        if (globalScope.EduPyTurtle && globalScope.EduPyTurtle.PYODIDE_TURTLE_SHIM) {
          py.FS.writeFile("/home/pyodide/turtle.py", globalScope.EduPyTurtle.PYODIDE_TURTLE_SHIM);
        }

        pyodideInstance = py;
        setStatus("ready", `CPython ${PYODIDE_VERSION} Ready`);
        return py;
      } catch (err) {
        pyodideLoadPromise = null;
        setStatus("error", err.message || "Failed to load CPython runtime");
        throw err;
      }
    })();

    return pyodideLoadPromise;
  }

  function formatPythonError(err) {
    const raw = String(err && err.message ? err.message : err);
    // Trim internal Pyodide / exec noise cleanly while keeping line number and Python error message
    const lines = raw.split(/\r?\n/);
    const idx = lines.findIndex((line) => line.includes('File "<exec>"'));
    if (idx !== -1) {
      return lines.slice(idx).join("\n");
    }
    return raw;
  }

  async function runCode(code, opts = {}) {
    const t0 = Date.now();
    const py = await ensurePyodide();

    const stdoutLines = [];
    const stderrLines = [];
    const inputQueue = Array.isArray(opts.inputs) ? [...opts.inputs] : null;
    const turtleEngine = opts.turtleEngine || (globalScope.EduPyTurtle ? globalScope.EduPyTurtle.createTurtleEngine() : null);

    py.setStdout({
      batched: (text) => {
        if (text !== undefined && text !== null) stdoutLines.push(String(text));
      }
    });
    py.setStderr({
      batched: (text) => {
        if (text !== undefined && text !== null) stderrLines.push(String(text));
      }
    });

    // Expose fresh per-run turtle & input bridges safely
    if (turtleEngine && globalScope.EduPyTurtle) {
      try { py.unregisterJsModule("_edupy_turtle_bridge"); } catch (_) {}
      py.registerJsModule("_edupy_turtle_bridge", globalScope.EduPyTurtle.createPyodideBridge(turtleEngine));
    }

    try { py.unregisterJsModule("_edupy_io_bridge"); } catch (_) {}
    py.registerJsModule("_edupy_io_bridge", {
      read_input: (promptText) => {
        if (inputQueue && inputQueue.length > 0) {
          return String(inputQueue.shift());
        }
        if (typeof opts.onInput === "function") {
          return String(opts.onInput(promptText || "") ?? "");
        }
        if (typeof globalScope.prompt === "function") {
          const val = globalScope.prompt(String(promptText || "Python input:"));
          return val === null ? "" : String(val);
        }
        return "";
      }
    });

    // Clear prior user globals/turtle module cache and install builtins.input bridge
    await py.runPythonAsync(`
import sys, builtins, _edupy_io_bridge
if 'turtle' in sys.modules:
    del sys.modules['turtle']
def _edupy_input(prompt=""):
    if prompt:
        print(str(prompt), end="")
    val = _edupy_io_bridge.read_input(str(prompt))
    if prompt:
        print(val)
    return val
builtins.input = _edupy_input
`);

    // Load packages if user imports built-in Pyodide packages (numpy, sympy, etc.)
    // Guard against custom shim module "turtle" or syntax issues before loadPackagesFromImports
    try {
      const codeWithoutTurtle = String(code || "")
        .replace(/^\s*(?:import\s+turtle\b.*|from\s+turtle\s+import\b.*)$/gm, "");
      if (/\b(import|from)\s+[a-zA-Z_][a-zA-Z0-9_]*/.test(codeWithoutTurtle)) {
        await py.loadPackagesFromImports(codeWithoutTurtle);
      }
    } catch (_) {
      // Ignore package resolution hints so Python reports accurate SyntaxError/ImportError below
    }

    const scope = py.globals.get("dict")();
    scope.set("__name__", "__main__");
    try {
      await py.runPythonAsync(code, { globals: scope });
      const ms = Date.now() - t0;
      return {
        ok: true,
        outputLines: stdoutLines,
        stderrLines,
        turtleEngine,
        ms
      };
    } catch (err) {
      const ms = Date.now() - t0;
      throw Object.assign(new Error(formatPythonError(err)), {
        formatted: formatPythonError(err),
        stderrLines,
        ms
      });
    } finally {
      try { scope.destroy(); } catch (_) {}
    }
  }

  const EduPyPyodide = {
    PYODIDE_VERSION,
    ensurePyodide,
    runCode,
    onStatusChange,
    getStatus: () => currentStatus,
    isLoaded: () => Boolean(pyodideInstance)
  };

  if (typeof module !== "undefined" && module.exports) {
    module.exports = EduPyPyodide;
  }
  if (globalScope) {
    globalScope.EduPyPyodide = EduPyPyodide;
  }
})(typeof window !== "undefined" ? window : globalThis);
