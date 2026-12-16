// edupy-challenges.js
// Shared Coding Challenges Catalog & Auto-Grader Engine.
// Supports both expression return tests (mode: "expr") and stdin/stdout tests (mode: "stdout")
// across EduPy Fast (JS) and CPython (Pyodide).

(function (globalScope) {
  "use strict";

  const DEFAULT_CHALLENGES = [
    {
      id: "ch1-temp-convert",
      levelId: "L1",
      order: 1,
      title: "Celsius to Fahrenheit",
      difficulty: "Beginner",
      xpReward: 30,
      description: "Write a function celsius_to_fahrenheit(c) that converts a temperature in Celsius to Fahrenheit using the formula (c * 9 / 5) + 32.",
      starterCode: "def celsius_to_fahrenheit(c):\n    # Return temperature in Fahrenheit\n    pass\n",
      hint: "Compute (c * 9 / 5) + 32 and return the numeric value.",
      tests: [
        { name: "Freezing point (0 C)", mode: "expr", call: "celsius_to_fahrenheit(0)", expected: "32", hidden: false },
        { name: "Boiling point (100 C)", mode: "expr", call: "celsius_to_fahrenheit(100)", expected: "212", hidden: false },
        { name: "Body temperature (37 C)", mode: "expr", call: "celsius_to_fahrenheit(37)", expected: "98.6", hidden: false },
        { name: "Equal point (-40 C)", mode: "expr", call: "celsius_to_fahrenheit(-40)", expected: "-40", hidden: true },
        { name: "Room temperature (25 C)", mode: "expr", call: "celsius_to_fahrenheit(25)", expected: "77", hidden: true }
      ]
    },
    {
      id: "ch2-grade-classifier",
      levelId: "L2",
      order: 2,
      title: "Exam Grade Classifier",
      difficulty: "Beginner",
      xpReward: 35,
      description: "Write a function classify_score(score) that returns 'Distinction' if score >= 90, 'Pass' if score >= 50, and 'Fail' if score < 50.",
      starterCode: "def classify_score(score):\n    # Check thresholds with if / elif / else\n    pass\n",
      hint: "Check score >= 90 first, then elif score >= 50, otherwise return 'Fail'.",
      tests: [
        { name: "Top score (95)", mode: "expr", call: "classify_score(95)", expected: "\"Distinction\"", hidden: false },
        { name: "Boundary pass (50)", mode: "expr", call: "classify_score(50)", expected: "\"Pass\"", hidden: false },
        { name: "Below passing (42)", mode: "expr", call: "classify_score(42)", expected: "\"Fail\"", hidden: false },
        { name: "Boundary distinction (90)", mode: "expr", call: "classify_score(90)", expected: "\"Distinction\"", hidden: true },
        { name: "Zero score (0)", mode: "expr", call: "classify_score(0)", expected: "\"Fail\"", hidden: true }
      ]
    },
    {
      id: "ch3-vowel-counter",
      levelId: "L3",
      order: 3,
      title: "Case-Insensitive Vowel Counter",
      difficulty: "Intermediate",
      xpReward: 45,
      description: "Write a function count_vowels(text) that returns the total number of English vowels (a, e, i, o, u — uppercase or lowercase) in the given string.",
      starterCode: "def count_vowels(text):\n    # Count both uppercase and lowercase vowels\n    pass\n",
      hint: "Convert text.lower() and check each character with `in \"aeiou\"`.",
      tests: [
        { name: "Mixed word ('EduPy')", mode: "expr", call: "count_vowels(\"EduPy\")", expected: "2", hidden: false },
        { name: "All caps ('AEIOU')", mode: "expr", call: "count_vowels(\"AEIOU\")", expected: "5", hidden: false },
        { name: "No vowels ('rhythm')", mode: "expr", call: "count_vowels(\"rhythm\")", expected: "0", hidden: false },
        { name: "Empty string", mode: "expr", call: "count_vowels(\"\")", expected: "0", hidden: true },
        { name: "Sentence with punctuation", mode: "expr", call: "count_vowels(\"Python 3.12 Rocks!\")", expected: "2", hidden: true }
      ]
    },
    {
      id: "ch4-sum-evens",
      levelId: "L4",
      order: 4,
      title: "Sum of Even Numbers",
      difficulty: "Intermediate",
      xpReward: 50,
      description: "Write a function sum_evens(nums) that returns the sum of all even integers inside the list nums.",
      starterCode: "def sum_evens(nums):\n    # Loop through nums and accumulate even numbers\n    pass\n",
      hint: "Initialize total = 0, iterate over nums, and add n when n % 2 == 0.",
      tests: [
        { name: "Mixed integers", mode: "expr", call: "sum_evens([1, 2, 3, 4, 6])", expected: "12", hidden: false },
        { name: "Only odd numbers", mode: "expr", call: "sum_evens([1, 3, 5, 7])", expected: "0", hidden: false },
        { name: "Empty list", mode: "expr", call: "sum_evens([])", expected: "0", hidden: true },
        { name: "Negative & zero values", mode: "expr", call: "sum_evens([-4, -1, 0, 2, 5])", expected: "-2", hidden: true }
      ]
    },
    {
      id: "ch5-factorial",
      levelId: "L5",
      order: 5,
      title: "Factorial Calculator",
      difficulty: "Intermediate",
      xpReward: 60,
      description: "Write a function factorial(n) that computes and returns n! (the product of integers 1..n). Remember that factorial(0) is 1.",
      starterCode: "def factorial(n):\n    # Handle n == 0 and compute n!\n    pass\n",
      hint: "If n <= 1 return 1; otherwise multiply iteratively or call n * factorial(n - 1).",
      tests: [
        { name: "Base case factorial(0)", mode: "expr", call: "factorial(0)", expected: "1", hidden: false },
        { name: "Small factorial(5)", mode: "expr", call: "factorial(5)", expected: "120", hidden: false },
        { name: "factorial(1)", mode: "expr", call: "factorial(1)", expected: "1", hidden: true },
        { name: "Larger factorial(7)", mode: "expr", call: "factorial(7)", expected: "5040", hidden: true }
      ]
    },
    {
      id: "ch6-safe-divide",
      levelId: "L6",
      order: 6,
      title: "Safe Division Guard",
      difficulty: "Master",
      xpReward: 75,
      description: "Write a function safe_divide(a, b) that divides a by b rounded to 2 decimal places using try/except. If b is 0, catch ZeroDivisionError and return 'Error: Division by zero'.",
      starterCode: "def safe_divide(a, b):\n    # Use try / except ZeroDivisionError\n    pass\n",
      hint: "Inside try: perform a / b and return round(a / b, 2). Catch ZeroDivisionError and return 'Error: Division by zero'.",
      tests: [
        { name: "Exact division (10, 2)", mode: "expr", call: "safe_divide(10, 2)", expected: "5", hidden: false },
        { name: "Zero divisor (10, 0)", mode: "expr", call: "safe_divide(10, 0)", expected: "\"Error: Division by zero\"", hidden: false },
        { name: "Repeating decimal (10, 3)", mode: "expr", call: "safe_divide(10, 3)", expected: "3.33", hidden: true },
        { name: "Negative numerator (-9, 4)", mode: "expr", call: "safe_divide(-9, 4)", expected: "-2.25", hidden: true }
      ]
    }
  ];

  function parseExpectedLiteral(rawExpected) {
    if (typeof rawExpected !== "string") return rawExpected;
    const trimmed = rawExpected.trim();
    if (trimmed === "True") return true;
    if (trimmed === "False") return false;
    if (trimmed === "None") return null;
    try {
      return JSON.parse(trimmed);
    } catch (_) {
      // Handle single-quoted Python string literals like 'Pass'
      if (
        (trimmed.startsWith("'") && trimmed.endsWith("'")) ||
        (trimmed.startsWith('"') && trimmed.endsWith('"'))
      ) {
        return trimmed.slice(1, -1);
      }
      return trimmed;
    }
  }

  function valuesEqual(actual, expected) {
    if (typeof actual === "number" && typeof expected === "number") {
      if (Number.isNaN(actual) && Number.isNaN(expected)) return true;
      return Math.abs(actual - expected) < 1e-6;
    }
    if (actual === expected) return true;
    if (actual === null || expected === null || typeof actual !== "object" || typeof expected !== "object") {
      return false;
    }
    if (Array.isArray(actual) !== Array.isArray(expected)) return false;
    if (Array.isArray(actual)) {
      if (actual.length !== expected.length) return false;
      for (let i = 0; i < actual.length; i++) {
        if (!valuesEqual(actual[i], expected[i])) return false;
      }
      return true;
    }
    const keysA = Object.keys(actual).filter((k) => !k.startsWith("__"));
    const keysB = Object.keys(expected).filter((k) => !k.startsWith("__"));
    if (keysA.length !== keysB.length) return false;
    return keysA.every((k) => Object.prototype.hasOwnProperty.call(expected, k) && valuesEqual(actual[k], expected[k]));
  }

  function formatDisplayValue(val) {
    if (val === undefined) return "undefined";
    if (val === null) return "None";
    if (val === true) return "True";
    if (val === false) return "False";
    if (typeof val === "string") return JSON.stringify(val);
    try {
      return JSON.stringify(val);
    } catch (_) {
      return String(val);
    }
  }

  async function runSingleTest(userCode, test, runnerFn) {
    const mode = test.mode === "stdout" ? "stdout" : "expr";
    const inputs = Array.isArray(test.inputs) ? test.inputs : [];

    if (mode === "stdout") {
      const res = await runnerFn(userCode, { inputs });
      const actualOut = (res.outputLines || []).join("\n").replace(/\r\n/g, "\n").trim();
      const expectedOut = String(test.expected || "").replace(/\r\n/g, "\n").trim();
      const passed = actualOut === expectedOut;
      return {
        passed,
        actualText: actualOut || "(empty output)",
        expectedText: expectedOut || "(empty output)",
        stdoutText: actualOut
      };
    }

    const callExpr = String(test.call || "").trim();
    if (!callExpr) {
      throw new Error("Test case is missing a call expression.");
    }
    const wrappedCode =
      String(userCode || "") +
      `\n\nimport json as _edupy_json\n__edupy_ret__ = (${callExpr})\nprint("__EDUPY_RET__:" + _edupy_json.dumps(__edupy_ret__))\n`;

    const res = await runnerFn(wrappedCode, { inputs });
    const lines = res.outputLines || [];
    const markerPrefix = "__EDUPY_RET__:";
    let sentinelIdx = -1;
    for (let i = lines.length - 1; i >= 0; i--) {
      if (String(lines[i]).startsWith(markerPrefix)) {
        sentinelIdx = i;
        break;
      }
    }
    if (sentinelIdx === -1) {
      throw new Error("Could not read return value from expression: " + callExpr);
    }

    const jsonPayload = String(lines[sentinelIdx]).slice(markerPrefix.length);
    const actualVal = JSON.parse(jsonPayload);
    const expectedVal = parseExpectedLiteral(test.expected);
    const passed = valuesEqual(actualVal, expectedVal);
    const userStdout = lines.filter((_, idx) => idx !== sentinelIdx).join("\n");

    return {
      passed,
      actualText: formatDisplayValue(actualVal),
      expectedText: formatDisplayValue(expectedVal),
      stdoutText: userStdout
    };
  }

  async function runChallengeTests(userCode, tests, opts = {}) {
    const runtime = opts.runtime === "pyodide" ? "pyodide" : "edupy";
    const eduPyRuntime = opts.eduPyRuntime || globalScope.EduPyRuntime ||
      (typeof require === "function" ? require("./main.js") : null);
    const pyodideRuntime = opts.pyodideRuntime || globalScope.EduPyPyodide;

    let runnerFn;
    if (runtime === "pyodide") {
      if (!pyodideRuntime || typeof pyodideRuntime.runCode !== "function") {
        throw new Error("CPython (Pyodide) runtime is not available.");
      }
      runnerFn = (src, runOpts) => pyodideRuntime.runCode(src, runOpts);
    } else {
      if (!eduPyRuntime || typeof eduPyRuntime.runCode !== "function") {
        throw new Error("EduPy runtime engine is not loaded.");
      }
      runnerFn = async (src, runOpts) => eduPyRuntime.runCode(src, runOpts);
    }

    const list = Array.isArray(tests) ? tests : [];
    const results = [];
    let passedCount = 0;
    let hiddenPassed = 0;
    let hiddenTotal = 0;

    for (let i = 0; i < list.length; i++) {
      const test = list[i];
      const isHidden = Boolean(test.hidden);
      if (isHidden) hiddenTotal++;

      try {
        const outcome = await runSingleTest(userCode, test, runnerFn);
        if (outcome.passed) {
          passedCount++;
          if (isHidden) hiddenPassed++;
        }
        results.push({
          index: i + 1,
          name: isHidden ? `Hidden Test #${i + 1}` : (test.name || `Test #${i + 1}`),
          hidden: isHidden,
          passed: outcome.passed,
          callText: isHidden ? null : (test.call || "(stdin -> stdout)"),
          actualText: isHidden ? null : outcome.actualText,
          expectedText: isHidden ? null : outcome.expectedText,
          stdoutText: outcome.stdoutText || "",
          error: null
        });
      } catch (err) {
        const errMsg = String(err && (err.formatted || err.message || err));
        results.push({
          index: i + 1,
          name: isHidden ? `Hidden Test #${i + 1}` : (test.name || `Test #${i + 1}`),
          hidden: isHidden,
          passed: false,
          callText: isHidden ? null : (test.call || "(stdin -> stdout)"),
          actualText: null,
          expectedText: isHidden ? null : String(test.expected || ""),
          stdoutText: "",
          error: isHidden ? "Runtime/syntax error on hidden input (" + errMsg.split(":")[0] + ")" : errMsg
        });
      }
    }

    return {
      allPassed: list.length > 0 && passedCount === list.length,
      passedCount,
      totalCount: list.length,
      hiddenPassed,
      hiddenTotal,
      results
    };
  }

  const api = {
    DEFAULT_CHALLENGES,
    parseExpectedLiteral,
    valuesEqual,
    runChallengeTests
  };

  if (typeof module !== "undefined" && module.exports) {
    module.exports = api;
  }
  if (globalScope) {
    globalScope.EduPyChallenges = api;
  }
})(typeof window !== "undefined" ? window : globalThis);
