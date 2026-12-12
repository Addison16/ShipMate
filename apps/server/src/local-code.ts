import { execFile } from "node:child_process";
import { transform } from "esbuild";
import { pythonBin } from "./pty.js";

type Language = "python" | "js" | "ts";
interface Completion {
  name: string;
  language: Language;
  instruction: string;
  stub: string;
}

const languages = new Map<string, Language>([
  ["py", "python"],
  ["python", "python"],
  ["python3", "python"],
  ["js", "js"],
  ["javascript", "js"],
  ["ts", "ts"],
  ["typescript", "ts"],
]);

// Restrict the fast path to an explicit, single, named function. Code comments,
// docstrings and examples can be much longer than the actual instructions.
export function functionCompletion(request: string): Completion | undefined {
  const parts = request.split(/^[ \t]*```/m);
  if (parts.length !== 3) return;
  const [before, block, after] = parts;
  if (!block) return;
  const instruction = [before, after].join("\n").trim();
  if (
    !/\b(?:implement|complete|finish|fill (?:in|out)|write)\b[^.!?\n]{0,80}\b(?:function|body|stub)\b/i.test(
      instruction,
    ) ||
    /\b(?:then|refactor|audit|debug|review|verify|run|execute|test|tests|benchmark|repository|repo|files?|patch|deploy|compare|explain|also|step[- ]by[- ]step)\b/i.test(
      instruction,
    ) ||
    /^(?:[-*]|\d+[.)])\s+/m.test(instruction) ||
    instruction.length >= 400
  )
    return;
  const language = languages.get(block.split("\n", 1)[0]?.trim().toLowerCase() ?? "");
  if (!language) return;
  const names = [
    ...block.matchAll(
      language === "python"
        ? /^(?:async\s+)?def\s+([a-z_]\w*)\s*\(/gim
        : /^(?:export\s+(?:default\s+)?)?(?:async\s+)?function\s+([\w$]+)\s*[(<]/gm,
    ),
  ];
  const name = names[0]?.[1];
  if (names.length !== 1 || !name) return;
  return { name, language, instruction, stub: block.slice(block.indexOf("\n") + 1) };
}

export function codeGuide(task: Completion) {
  if (
    /\b(?:documentation|docstrings?|comments?|examples?|explanation)\b/i.test(
      task.instruction.replace(/\bno\b[^.\n]*/gi, ""),
    )
  )
    return "";
  return "Keep the signature. Write the implementation without repeating the prompt, docstring or examples.";
}

// Fixed parser only. Model output is data on stdin, never a command or an import.
// Compiling the AST also catches invalid control flow that ast.parse alone accepts.
const PYTHON_CHECK = String.raw`
import ast, builtins, json, re, symtable, sys
try:
    import resource
    resource.setrlimit(resource.RLIMIT_CPU, (1, 1))
    resource.setrlimit(resource.RLIMIT_AS, (192 * 1024 * 1024,) * 2)
except (ImportError, OSError, ValueError):
    pass
name, code, stub = json.loads(sys.stdin.buffer.read())

def unbound(scope, defined):
    for symbol in scope.get_symbols():
        if symbol.is_referenced() and symbol.is_global() and symbol.get_name() not in defined:
            return symbol.get_name()
    for child in scope.get_children():
        missing = unbound(child, defined)
        if missing:
            return missing

def conflicts(value):
    # Only direct calls with literal expected results. Never evaluate examples.
    lines = stub.splitlines()
    for i, raw in enumerate(lines):
        line = raw.strip()
        if line.startswith(">>> " + name + "(") and i + 1 < len(lines):
            expected = lines[i+1].strip()
        elif line.startswith(name + "("):
            parts = re.split(r"\)\s*(?:==>|=>|==|->|→|➞)\s*", line, maxsplit=1)
            if len(parts) != 2:
                continue
            expected = parts[1]
        else:
            continue
        try:
            literal = ast.parse(expected, mode="eval").body
        except (SyntaxError, ValueError):
            continue
        if isinstance(literal, ast.Constant) and literal.value is not ... and literal.value != value:
            return True

def check():
    tree = ast.parse(code)
    compile(tree, "<answer>", "exec")
    funcs = [f for f in tree.body if isinstance(f, (ast.FunctionDef, ast.AsyncFunctionDef)) and f.name == name]
    if not funcs:
        return "missing"
    fn = funcs[-1]
    body = fn.body[1:] if ast.get_docstring(fn, clean=False) is not None else fn.body
    if all(isinstance(s, ast.Pass) or (isinstance(s, ast.Expr) and isinstance(s.value, ast.Constant) and s.value.value is ...) for s in body):
        return "stub"
    if len(body) == 1 and isinstance(body[0], ast.Return) and isinstance(body[0].value, ast.Constant):
        if not fn.decorator_list and conflicts(body[0].value.value):
            return "constant"
    # A pasted helper, annotation or star import may supply names outside the answer.
    if not re.search(r"\bimport\s+\*|\b(?:globals|exec)\s*\(", code + "\n" + stub):
        root = symtable.symtable(code, "<answer>", "exec")
        defined = set(dir(builtins)) | set(root.get_identifiers()) | set(re.findall(r"\w+", stub))
        for child in root.get_children():
            if child.get_name() == name:
                missing = unbound(child, defined)
                if missing:
                    return "unbound " + missing
    return "ok"

try:
    print(check())
except SyntaxError as e:
    print("syntax", e.lineno or 1)
`;

function pythonCheck(task: Completion, code: string, signal: AbortSignal): Promise<string> {
  return new Promise((resolve) => {
    const parser = execFile(
      pythonBin(),
      ["-I", "-B", "-S", "-c", PYTHON_CHECK],
      {
        env: { PATH: process.env.PATH },
        timeout: 2500,
        maxBuffer: 4096,
        signal,
        killSignal: "SIGKILL",
      },
      (err, stdout) => resolve(err ? "unavailable" : stdout.trim()),
    );
    parser.stdin?.on("error", () => resolve("unavailable"));
    parser.stdin?.end(JSON.stringify([task.name, code, task.stub.slice(0, 65536)]));
  });
}

export const parserUnavailable = "The local syntax check could not run.";
export async function codeProblem(task: Completion, answer: string, signal: AbortSignal) {
  const parts = answer.trim().split(/^[ \t]*```/m);
  if (parts.length % 2 === 0) return "The answer ends inside an unfinished code block.";
  const blocks = parts.filter((_, i) => i % 2);
  const block = blocks.find((b) => {
    const lang = b.split("\n", 1)[0]?.trim().toLowerCase();
    return !lang || languages.get(lang) === task.language;
  });
  const code = block ? block.slice(block.indexOf("\n") + 1) : answer;
  if (code.length > 65536 || signal.aborted) return parserUnavailable;
  if (task.language === "python") {
    const result = await pythonCheck(task, code, signal);
    if (result === "ok") return;
    if (result === "missing") return `The answer is missing the requested function ${task.name}().`;
    if (result === "stub") return `The function ${task.name}() still has no implementation.`;
    if (result === "constant")
      return "The function always returns the same value, contradicting a supplied example.";
    if (/^unbound [a-z_]\w*$/i.test(result))
      return `The function references an undefined Python name: ${result.slice(8)}.`;
    if (/^syntax \d+$/.test(result)) return `Python syntax error on line ${result.slice(7)}.`;
    return parserUnavailable;
  }
  try {
    const output = await transform(code, { loader: task.language, logLevel: "silent" });
    const declarations = [
      ...output.code.matchAll(
        /^(?:export (?:default )?)?(?:(?:async )?function\*? |(?:var|const|let) )([\w$]+)/gm,
      ),
    ];
    if (!declarations.some((m) => m[1] === task.name))
      return `The answer is missing the requested function ${task.name}().`;
  } catch (error) {
    return error instanceof Error && "errors" in error
      ? "The local JavaScript or TypeScript syntax check failed."
      : parserUnavailable;
  }
}
