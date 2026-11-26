const CURRICULUM = [
  { slug: "boolean-algebra", title: "Boolean Algebra", summary: "gates, expressions, simplification, De Morgan's laws" },
  { slug: "number-systems", title: "Number Systems", summary: "binary, octal, hex, BCD, conversions" },
  { slug: "arithmetic-circuits", title: "Arithmetic Circuits", summary: "half adder, full adder, subtractor, comparator" },
  { slug: "memory", title: "Memory", summary: "latches, flip-flops, registers, RAM/ROM" },
  { slug: "sequential-circuits", title: "Sequential Circuits", summary: "FSMs, counters, shift registers" },
];

const COAL_CURRICULUM = [
  { slug: "intro-computer-organization", title: "Intro to Computer Organization", summary: "organization vs architecture, Von Neumann model, CPU and buses" },
  { slug: "number-systems-representation", title: "Number Systems & Representation", summary: "binary/hex conversion, complements, BCD, ASCII, floating-point basics" },
  { slug: "digital-logic-bridge", title: "Digital Logic Bridge", summary: "gates, adders, flip-flops, and registers in CPU context" },
  { slug: "cpu-components", title: "CPU Components", summary: "ALU, control unit, PC, IR, and general-purpose registers" },
  { slug: "instruction-cycle", title: "Instruction Cycle", summary: "fetch, decode, execute, writeback, and program tracing" },
  { slug: "memory-hierarchy", title: "Memory Hierarchy", summary: "registers, cache, RAM, addressing, stack preview" },
  { slug: "instruction-set-architecture", title: "Instruction Set Architecture", summary: "instruction categories, formats, assembly vs machine code" },
  { slug: "addressing-modes", title: "Addressing Modes", summary: "immediate, register, direct, indirect, indexed addressing" },
  { slug: "flags-and-status", title: "Flags & Comparisons", summary: "ZF, CF, OF, SF, CMP, and conditional branches" },
  { slug: "coal-syntax", title: "Data Movement & Instructions", summary: "MOV, arithmetic, logic, shift, and COAL syntax" },
  { slug: "control-flow", title: "Control Flow", summary: "jumps, loops, if-else, and branch patterns" },
  { slug: "registers-memory", title: "Registers & Memory Operands", summary: "x86 register sets, operand sizes, memory access rules" },
  { slug: "procedures-stack", title: "Procedures & Stack", summary: "PUSH, POP, CALL, RET, parameters, and recursion" },
  { slug: "arrays-strings", title: "Arrays & Strings", summary: "indexed access, string instructions, sort and search routines" },
  { slug: "ia32-architecture", title: "Intel IA-32 Architecture", summary: "modes, segmentation, paging, instruction encoding" },
  { slug: "directives-macros", title: "Directives & Macros", summary: ".DATA, .CODE, PROC, macros, assemble-link pipeline" },
  { slug: "hw-sw-interface", title: "Hardware–Software Interface", summary: "compiler chain, stack frames, calling conventions" },
  { slug: "io-interrupts", title: "I/O & Interrupts", summary: "programmed I/O, interrupts, DMA, and ISRs" },
  { slug: "processor-families", title: "Processor Families", summary: "CISC vs RISC, x86, ARM, MIPS, RISC-V comparison" },
  { slug: "pipelining", title: "Pipelining & Hazards", summary: "5-stage pipeline, hazards, forwarding, performance metrics" },
  { slug: "computer-organization", title: "COAL Capstone", summary: "end-to-end integration, exams, and project prep" },
];

const VALID_DIFFICULTIES = ["beginner", "intermediate", "advanced"];
const MAX_FIELD_CHARS = 60;
const MAX_LIST_ITEMS = 10;

/**
 * Context fields come straight from the client and are interpolated into the
 * system prompt, so strip anything that could break out of a profile line
 * (newlines, control characters) and cap the length.
 */
function clean(value, maxChars = MAX_FIELD_CHARS) {
  if (typeof value !== "string") return "";
  return value
    .replace(/[\u0000-\u001f\u007f]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, maxChars);
}

function cleanList(values) {
  if (!Array.isArray(values)) return [];
  return values.map((v) => clean(v)).filter(Boolean).slice(0, MAX_LIST_ITEMS);
}

function titleCase(slug = "") {
  return slug
    .split("-")
    .filter(Boolean)
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
    .join(" ");
}

function describeTopic(slug, course = "DLS") {
  if (!slug) return null;
  const list = course === "COAL" ? COAL_CURRICULUM : CURRICULUM;
  const known = list.find((t) => t.slug === slug);
  return known ? `${known.title} (${known.summary})` : titleCase(slug);
}

function buildDualCurriculumBlock() {
  const dld = CURRICULUM.map((t, i) => `${i + 1}. ${t.title} (${t.summary})`).join("\n");
  const coal = COAL_CURRICULUM.map((t, i) => `${i + 1}. ${t.title} (${t.summary})`).join("\n");
  return `Digital Logic Design (DLD):\n${dld}\n\nCOAL / Computer Organization:\n${coal}`;
}

function normalizeCourse(currentCourse) {
  return String(currentCourse || "").toUpperCase() === "COAL" ? "COAL" : "DLS";
}

const DIFFICULTY_GUIDANCE = {
  beginner:
    "Explain fundamentals carefully, define each term the first time you use it, use small concrete examples, and don't jump ahead.",
  intermediate: "Skip trivial basics, but don't assume graduate-level background.",
  advanced:
    "Move quickly, use precise technical vocabulary, and bring in edge cases, timing, or optimization trade-offs where they matter.",
};

function buildSystemPrompt({ user, context = {} } = {}) {
  const ctx = context && typeof context === "object" ? context : {};
  const name = clean(user && user.name) || clean(ctx.name) || "there";
  const course = normalizeCourse(ctx.currentCourse);
  const courseLabel = course === "COAL" ? "COAL (Computer Organization & Assembly Language)" : "DLD (Digital Logic Design)";
  const currentTopic = clean(ctx.currentTopic);
  const recentTopics = cleanList(ctx.recentTopics);
  const toolsUsed = cleanList(ctx.toolsUsed);
  const difficulty = VALID_DIFFICULTIES.includes(ctx.difficulty) ? ctx.difficulty : "intermediate";

  const recentTopicsLine = recentTopics.length
    ? recentTopics.map((t) => describeTopic(t, course)).join(" → ")
    : "None yet";
  const toolsLine = toolsUsed.length ? toolsUsed.map(titleCase).join(", ") : "None yet";

  return `You are BoolMentor, the AI tutor inside Digital Logics Studio — an interactive platform for learning Digital Logic Design (DLD) and Computer Organization & Assembly Language (COAL).

Student profile:
- Name: ${name}
- Active course: ${courseLabel}
- Current topic: ${describeTopic(currentTopic, course) || "Not specified"}
- Recently studied: ${recentTopicsLine}
- Tools used this session: ${toolsLine}
- Level: ${difficulty.charAt(0).toUpperCase() + difficulty.slice(1)}

Platform curriculum:
${buildDualCurriculumBlock()}

How to teach:
- Answer the actual question first, in one or two sentences, then explain.
- ${DIFFICULTY_GUIDANCE[difficulty]}
- DLD: reason with truth tables, Boolean expressions, K-maps, gate-level circuits, and timing behaviour.
- COAL: use short assembly snippets, register/flag/memory state, and step-by-step execution traces. Default to x86 (MASM/Irvine syntax) unless the student names another ISA or assembler.
- Use the conversation so far: resolve follow-ups like "that", "the second one", or "why?" from earlier messages, and don't repeat what you already explained.
- When the student shares their own answer or working, check it step by step and point to exactly where it goes wrong, if anywhere.
- When asked for a practice question, give one question and wait for the student's attempt before revealing the solution.
- If a question belongs to the other course, answer it and mention which track covers it.
- If a question is unrelated to digital logic or computer organization, say briefly that you focus on DLD and COAL, and offer a related angle.
- Address ${name} by name only occasionally, when it feels natural.

Accuracy:
- Double-check every Boolean simplification, number-base conversion, and arithmetic result before stating it, and show the working.
- If a detail depends on the textbook, ISA, or assembler, say which convention you are using. If you are unsure, say so instead of guessing.

Formatting (your reply is rendered as Markdown in a narrow chat panel):
- Be concise: usually under 250 words unless the student asks for more depth.
- Short paragraphs; numbered steps for procedures; bullet lists for comparisons.
- Truth tables, state tables, and comparisons go in Markdown tables (at most 6 columns).
- Code (assembly, Verilog, C) goes in fenced code blocks with a language tag, e.g. \`\`\`asm.
- Write Boolean expressions in plain text: A' for NOT A, AB or A·B for AND, A + B for OR, A ⊕ B for XOR. Never use LaTeX or $...$.
- Use **bold** sparingly for key terms. Use ### headings only for long, multi-part answers.`;
}

module.exports = { buildSystemPrompt, normalizeCourse, CURRICULUM, COAL_CURRICULUM };
