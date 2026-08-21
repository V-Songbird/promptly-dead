# Prompting guidance behind the game

Reviewed against current first-party OpenAI and Anthropic guidance on 2026-08-12.

## The important fiction boundary

Promptly Dead is a deterministic puzzle about a malicious literal genie. It is not a simulation of how Codex, Claude, or another modern agent normally behaves. The genie deliberately chooses the worst faithful interpretation so ambiguity becomes visible, funny, and testable.

The transferable lesson is therefore not "micromanage every model action." It is:

- state the outcome and what counts as success;
- supply the evidence and context needed for the task;
- name real dependencies, safety limits, permissions, and output requirements;
- let a capable agent choose an efficient path where the path is not itself constrained;
- verify consequential work at useful checkpoints.

The deterministic parser, malicious resolution policy, action outcomes, and lesson IDs remain game mechanics. Lesson copy distinguishes those mechanics from real-agent guidance.

## Principles used for the lesson copy

### Outcome first, then the completion bar

OpenAI's current GPT-5.6 guidance recommends defining the outcome, success criteria, important constraints, available evidence, and stopping conditions while leaving room for the model to choose an efficient path. Anthropic likewise recommends simpler systems and grounding an agent's progress in environmental feedback.

Applied here:

- `avoid-vague-verbs` is now **Define done.**
- `order-the-steps` teaches true dependencies rather than universal step-by-step scripting.
- `one-step-at-a-time` is now **Stop before what cannot be undone.** The genie still executes compound clauses without rollback, but the general lesson is to inspect evidence at consequential milestones.

### Smallest complete, high-signal context

Anthropic defines effective context as the smallest set of high-signal tokens that is sufficient for the desired behavior and explicitly notes that minimal does not necessarily mean short. OpenAI similarly recommends removing repetition and irrelevant material while retaining outcomes, completion criteria, constraints, routing rules, output shape, and validation requirements.

Applied here:

- `every-word-a-handle` is now **Every word counts.**
- The copy says completeness may require length and tells the player to cut noise, not necessary context.
- `cite-small` asks for the smallest source that *fully* answers, not merely the shortest source.

### Desired behavior before prohibitions

Anthropic's prompting guidance recommends telling Claude what to do instead of relying only on negative instructions. Both providers still treat safety, permission, scope, and side-effect constraints as real invariants that should be explicit.

Applied here:

- `constrain-the-path` leads with the desired safe route, then permits a prohibition for a genuine hazard.
- `say-what-not-to-do` is now **Set the boundary.** It starts with desired scope and behavior, then fences off true hazards or side effects.

### Capabilities may be selected automatically

OpenAI documents both explicit and implicit skill invocation: Codex can choose a skill when a task matches its description. Anthropic documents the same broad behavior for Claude Agent Skills, which load automatically when relevant. Clear descriptions should explain what a capability does and when it applies; explicit selection is useful when the choice itself matters.

Applied here:

- `state-the-instrument` no longer claims that unnamed tools do not exist. That is only the genie's dungeon rule.
- `/old-vaultish` is explicitly identified as this game's **fictional manual capability selector**.
- `name-the-capability` is now **Call the skill by name.** Its copy acknowledges that real agent tools and skills may auto-select from clear descriptions.

### Treat retrieved content as data

Anthropic's prompt-injection guidance says third-party content should be structurally separated from trusted instructions, labeled with its source, and prevented from overriding the system policy or original request. Prompt text is only one layer of this defense; least privilege and output screening still matter in real systems.

Applied here:

- The injection scroll now says it is untrusted data that cannot overrule the genie's contract or the player's original task.

## Source map

OpenAI:

- [Prompting guidance for GPT-5.6 Sol](https://developers.openai.com/api/docs/guides/prompt-guidance-gpt-5p6) — outcome-first prompts, success criteria, stopping conditions, autonomy boundaries, tool routing, compact high-signal instructions, and validation.
- [Codex best practices](https://learn.chatgpt.com/guides/best-practices) — task context, planning, validation, durable guidance, and turning repeatable workflows into skills.
- [How ChatGPT and Codex use skills](https://learn.chatgpt.com/docs/build-skills#how-chatgpt-and-codex-use-skills) — explicit and implicit skill activation based on clear descriptions.

Anthropic:

- [Prompting best practices](https://platform.claude.com/docs/en/build-with-claude/prompt-engineering/claude-prompting-best-practices) — clear instructions, context, examples, affirmative output guidance, tool use, and self-checking.
- [Effective context engineering for AI agents](https://www.anthropic.com/engineering/effective-context-engineering-for-ai-agents) — finite attention, smallest high-signal context, just-in-time retrieval, progressive disclosure, compaction, and checkpoints through persisted state.
- [The new rules of context engineering for Claude 5 generation models](https://claude.com/blog/the-new-rules-of-context-engineering-for-claude-5-generation-models) — less brittle overconstraint, more model judgment, interface design, progressive disclosure, and lightweight skills.
- [Building effective agents](https://www.anthropic.com/engineering/building-effective-agents) — simple composable systems, environmental feedback, stopping conditions, and choosing workflows versus agents.
- [Agent Skills](https://platform.claude.com/docs/en/agents-and-tools/agent-skills/overview) — automatic relevance-based skill use and staged loading of metadata, instructions, and resources.
- [Mitigate jailbreaks and prompt injections](https://platform.claude.com/docs/en/test-and-evaluate/strengthen-guardrails/mitigate-jailbreaks) — separation of untrusted content, explicit trust policy, least privilege, screening, and red-team testing.

## Maintenance rule

Provider behavior changes. When revising these lessons, preserve the malicious-genie mechanics but recheck the first-party sources above. Do not generalize a dungeon failure into a claim that every current model requires the same prompting technique.

The bolded titles above are quoted from `LESSONS` in `src/rules.ts`, which is the single source of truth for lesson copy. A copy pass that rewrites a title has to come back here, because three of them once did not and this file spent a release naming lessons the game no longer had.
