# Prompt Engineering Best Practices (Anthropic / OpenAI / Google)

Compiled from official documentation for optimizing CiteMine's LLM prompts.
Last updated: 2026-03-16

## Sources
- Anthropic: https://docs.anthropic.com/en/docs/build-with-claude/prompt-engineering/be-clear-and-direct
- OpenAI: https://platform.openai.com/docs/guides/prompt-engineering
- Google: https://ai.google.dev/gemini-api/docs/prompting-strategies

---

## 1. Structure and Organization

### All three providers agree: Use clear delimiters
- **Anthropic**: XML tags (`<instructions>`, `<context>`, `<documents>`, `<document index="n">`)
- **OpenAI**: Delimiters (```, """, XML tags, section titles)
- **Google**: XML tags or Markdown headings. Recommends `<role>`, `<instructions>`, `<constraints>`, `<output_format>`

### Recommended ordering (cross-provider consensus)
1. Role/identity
2. Task description
3. Constraints and rules
4. Output format specification
5. Examples (if needed)
6. Input data / context
7. Reminder of key instructions (for long-context prompts)

### Long context best practice
- **Anthropic**: "Put longform data at the top, above your query and instructions. Queries at the end can improve response quality by up to 30%."
- **Google**: "Supply all the context first. Place specific instructions or questions at the very END of the prompt."
- **Pattern**: Instructions → Data/Documents → Final instruction/question reminder

## 2. Clarity and Directness

### Be specific, not vague
- Anthropic: "Think of Claude as a brilliant but new employee who lacks context. Show your prompt to a colleague — if they'd be confused, the model will be too."
- OpenAI: "GPT model is like a junior coworker — explicit instructions create specific output."
- Google: "Be precise and direct. State your goal clearly. Avoid unnecessary or overly persuasive language."

### Affirmative over negative
- Anthropic: "Tell Claude what to do instead of what not to do"
- Google: Same recommendation
- Example: "Respond in flowing prose paragraphs" > "Do not use bullet points"

### Quantify when possible
- "2-3 paragraphs" > "a short response"
- "Select up to 10 papers" > "select the relevant papers"

## 3. Structured Output / JSON

### Cross-provider safe approach (for multi-provider dispatch)
Since CiteMine dispatches to OpenAI/Anthropic/Gemini, we cannot use provider-specific JSON modes:
- **OpenAI**: `response_format: { type: "json_object" }` — OpenAI-only
- **Google**: `responseMimeType: "application/json"` + `responseJsonSchema` — Gemini-only
- **Anthropic**: No native JSON mode

**Safe pattern**: Ask for JSON in the prompt + provide a complete example + validate with Zod + use `jsonrepair` for malformed output.

### Best practices for JSON prompts
- Include a complete JSON example in the prompt
- Describe each field's purpose and type
- Google: "Use the `description` field in your schema to provide clear instructions about what each property represents"
- OpenAI: "Structured Outputs guarantees syntax, not semantics — always validate"
- State what to do when input doesn't match expected format (return null/empty)

## 4. Grounding and Hallucination Prevention

### Explicit grounding instructions
- Anthropic: "Ask Claude to quote relevant parts of documents first before carrying out its task"
- Google (Gemini 3): "Treat the provided context as the absolute limit of truth; any facts not directly mentioned must be considered completely unsupported."
- OpenAI: Ask for citations for every factual claim

### Evidence-based response pattern
1. Tell the model to use ONLY provided evidence
2. Number/label each source clearly
3. Require inline citations
4. Ask it to distinguish between well-supported and tentative conclusions
5. Explicitly instruct: "If the evidence doesn't support an answer, say so"

### Document structure for RAG
- Anthropic recommends: `<document index="n">` with `<document_content>` and `<source>` subtags
- Google recommends: Clear context boundaries with tags
- **Pattern for evidence items:**
```
<evidence index="1" id="ctx-abc123">
<source>Journal Name | 2024 | quality: top-tier | cited: 150</source>
<content>The actual evidence text...</content>
</evidence>
```

## 5. Few-Shot Examples

### All three recommend examples
- Google: "We recommend to ALWAYS include few-shot examples. Prompts without few-shot examples are likely to be less effective."
- Anthropic: "Include 3-5 examples for best results. Wrap in `<example>` tags."
- OpenAI: "Show the pattern you want, including edge cases"

### Example quality matters
- Use relevant, diverse examples that cover edge cases
- Consistent formatting across all examples
- For JSON output: include a complete, realistic example

## 6. Multilingual Support

### Cross-provider pattern
- "Respond in the same language as the user's question"
- Keep technical/academic terms in English even for non-English output
- Explicitly state which fields should be in which language

## 7. Role Prompting

### All three support role setting
- Anthropic: "Setting a role in the system prompt focuses behavior and tone. Even a single sentence makes a difference."
- Google: Use `<role>` tag or Markdown `# Identity` section
- OpenAI: Use system message for role definition

### Effective role pattern
```
You are [specific expert role] with [relevant expertise].
Your task is to [specific action] by [method/approach].
```

## 8. Provider-Specific Notes

### Anthropic (Claude 4.6)
- More concise and direct than previous models
- XML tags are first-class — models are trained to respect them
- "Prefer general instructions over prescriptive steps — Claude's reasoning frequently exceeds what a human would prescribe"
- Supports adaptive thinking — can be guided with prompts
- Sensitive to system prompt complexity (may overtrigger thinking)

### OpenAI (GPT-5)
- "Define the agent's role, enforce structured tool use with examples"
- Structured Outputs with JSON Schema is the gold standard for JSON (but OpenAI-only)
- Reasoning models need less hand-holding ("give them a goal, trust them")
- GPT models need explicit step-by-step instructions

### Google (Gemini 3)
- "Control output verbosity — Gemini 3 provides direct, efficient answers by default"
- Add current year awareness: "Remember it is 2026 this year"
- Add knowledge cutoff: "Your knowledge cutoff date is January 2025"
- "Handle multimodal inputs coherently — treat them as equal-class inputs"
- Supports `<role>`, `<instructions>`, `<constraints>`, `<output_format>` tag structure

---

## Application to CiteMine Prompts

### PlannerPrompt (query expansion → JSON)
- Current: Well-structured with Task → Steps → Schema → Example
- Improvements needed:
  - Wrap output schema section in clearer delimiters
  - The JSON example is good — matches best practices
  - Current year injection (already fixed to function)

### AnswerPrompt (evidence synthesis → prose)
- Current: Well-structured with ## sections in system prompt
- Improvements needed:
  - Evidence items should use `<evidence>` tags with clear boundaries (Anthropic doc pattern)
  - Add instruction reminder AFTER evidence block (long-context best practice)
  - System prompt is good but could be more concise (Claude 4.6 prefers directness)

### FilterPrompt (paper selection → JSON)
- Current: Minimal and clean
- Improvements needed:
  - Could benefit from one concrete few-shot example showing selection reasoning
  - Already follows role → task → output schema pattern
