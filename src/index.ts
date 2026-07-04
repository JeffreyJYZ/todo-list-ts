import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { Command } from "commander";
import pc from "picocolors";

type TodoStatus = "open" | "done";

type Todo = {
	id: number;
	title: string;
	status: TodoStatus;
	createdAt: string;
	updatedAt: string;
	completedAt: string | null;
};

type TodoStore = {
	version: 1;
	todos: Todo[];
};

const storagePath = path.resolve(
	"C:/disk-files/coding/storage/my-todos/todos.json",
);
const appName = "Neon Tasks";

const theme = {
	primary: pc.cyan,
	secondary: pc.blue,
	accent: pc.magenta,
	success: pc.green,
	warning: pc.yellow,
	danger: pc.red,
	muted: pc.dim,
	strong: pc.bold,
};

/**
 * Applies a repeating accent palette to a string so headings feel more vivid
 * than the surrounding monochrome terminal output.
 *
 * @param text The raw text to colorize character by character.
 * @returns The input text with alternating picocolors styling applied.
 */
function tint(text: string): string {
	const palette = [pc.cyan, pc.blue, pc.magenta, pc.yellow];
	return text
		.split("")
		.map((character, index) => {
			const color = palette[index % palette.length] ?? pc.white;
			return color(character);
		})
		.join("");
}

/**
 * Produces a stylized divider line, optionally embedding a section label in
 * the middle so output blocks are visually separated.
 *
 * @param label Optional text to display inside the divider.
 * @returns A colorized divider string ready for console output.
 */
function rule(label?: string): string {
	const line = "=".repeat(16);
	return theme.secondary(
		label ? `${line} ${label} ${line}` : `${line}${line}`,
	);
}

/**
 * Pads a string with trailing spaces until it reaches the requested width.
 * This keeps tabular CLI output aligned even when ANSI styling is applied.
 *
 * @param value The rendered value to pad.
 * @param width The desired minimum width.
 * @returns The original string when already wide enough, otherwise a padded version.
 */
function pad(value: string, width: number): string {
	if (value.length >= width) {
		return value;
	}
	return value + " ".repeat(width - value.length);
}

/**
 * Trims text so it fits within a fixed-width column while preserving room for
 * an ellipsis when truncation is needed.
 *
 * @param value The text to display.
 * @param width The maximum number of characters allowed.
 * @returns A string that fits the requested width.
 */
function truncate(value: string, width: number): string {
	if (value.length <= width) {
		return value;
	}
	if (width <= 3) {
		return value.slice(0, width);
	}
	return `${value.slice(0, width - 3)}...`;
}

/**
 * Formats an ISO timestamp using a human-readable locale format for detail
 * panels and activity listings.
 *
 * @param iso An ISO-8601 date string.
 * @returns A localized date and time string.
 */
function formatDate(iso: string): string {
	return new Intl.DateTimeFormat("en", {
		dateStyle: "medium",
		timeStyle: "short",
	}).format(new Date(iso));
}

/**
 * Converts an ISO timestamp into a compact relative age such as minutes,
 * hours, or days ago for the list view.
 *
 * @param iso An ISO-8601 date string to compare against the current time.
 * @returns A short relative age label.
 */
function formatAge(iso: string): string {
	const now = Date.now();
	const time = new Date(iso).getTime();
	const minutes = Math.max(1, Math.floor((now - time) / 60000));
	if (minutes < 60) {
		return `${minutes}m ago`;
	}
	const hours = Math.floor(minutes / 60);
	if (hours < 24) {
		return `${hours}h ago`;
	}
	const days = Math.floor(hours / 24);
	return `${days}d ago`;
}

/**
 * Ensures the todo storage directory and JSON file exist before any read or
 * write operation occurs.
 *
 * If the file is missing, an empty versioned store is created automatically.
 *
 * @returns A promise that resolves once the store is guaranteed to exist.
 */
async function ensureStore(): Promise<void> {
	await mkdir(path.dirname(storagePath), { recursive: true });
	try {
		await readFile(storagePath, "utf8");
	} catch {
		const initialStore: TodoStore = { version: 1, todos: [] };
		await writeStore(initialStore);
	}
}

/**
 * Loads the persisted todo store from disk and normalizes each record so older
 * or partially malformed entries still conform to the current runtime shape.
 *
 * @returns A validated todo store object.
 * @throws When the root JSON structure does not match the expected schema.
 */
async function readStore(): Promise<TodoStore> {
	await ensureStore();
	const content = await readFile(storagePath, "utf8");
	const parsed = JSON.parse(content) as Partial<TodoStore>;
	if (parsed.version !== 1 || !Array.isArray(parsed.todos)) {
		throw new Error(`Invalid todo store at ${storagePath}`);
	}

	return {
		version: 1,
		todos: parsed.todos
			.filter(
				(todo): todo is Todo =>
					typeof todo?.id === "number" &&
					typeof todo?.title === "string",
			)
			.map((todo) => ({
				id: todo.id,
				title: todo.title,
				status: todo.status === "done" ? "done" : "open",
				createdAt:
					typeof todo.createdAt === "string"
						? todo.createdAt
						: new Date().toISOString(),
				updatedAt:
					typeof todo.updatedAt === "string"
						? todo.updatedAt
						: new Date().toISOString(),
				completedAt:
					typeof todo.completedAt === "string"
						? todo.completedAt
						: null,
			})),
	};
}

/**
 * Persists the current todo store to disk using pretty-printed JSON so the
 * file remains easy to inspect or edit manually.
 *
 * @param store The fully materialized store object to save.
 * @returns A promise that resolves when the write completes.
 */
async function writeStore(store: TodoStore): Promise<void> {
	await mkdir(path.dirname(storagePath), { recursive: true });
	await writeFile(storagePath, `${JSON.stringify(store, null, 2)}\n`, "utf8");
}

/**
 * Computes the next numeric identifier for a new todo by scanning the existing
 * collection for the current highest id.
 *
 * @param todos The existing todo list.
 * @returns The next available positive integer id.
 */
function nextId(todos: Todo[]): number {
	return todos.reduce((maxId, todo) => Math.max(maxId, todo.id), 0) + 1;
}

/**
 * Resolves a todo from the current store using the raw id argument supplied by
 * the CLI, validating both the identifier format and lookup result.
 *
 * @param todos The list of todos to search.
 * @param idText The user-supplied id argument.
 * @returns The matching todo record.
 * @throws When the id is not a positive integer or no matching todo exists.
 */
function findTodo(todos: Todo[], idText: string): Todo {
	const id = Number(idText);
	if (!Number.isInteger(id) || id < 1) {
		throw new Error(`Invalid todo id: ${idText}`);
	}
	const todo = todos.find((item) => item.id === id);
	if (!todo) {
		throw new Error(`Todo #${id} was not found`);
	}
	return todo;
}

/**
 * Renders a color-coded status label for a todo so list and spotlight views use
 * a consistent visual vocabulary.
 *
 * @param status The todo status to present.
 * @returns A styled terminal label representing the status.
 */
function statusBadge(status: TodoStatus): string {
	return status === "done"
		? theme.success(theme.strong("DONE"))
		: theme.warning(theme.strong("OPEN"));
}

/**
 * Builds the checkbox-style glyph shown beside a todo title.
 *
 * @param todo The todo record being displayed.
 * @returns A styled marker indicating whether the todo is open or done.
 */
function todoMarker(todo: Todo): string {
	return todo.status === "done" ? theme.success("[x]") : theme.warning("[ ]");
}

/**
 * Prints a shared header block for dashboard-style output, including the app
 * title and active storage path.
 *
 * @param subtitle Short contextual text describing the current screen.
 */
function printHeader(subtitle: string): void {
	console.log("");
	console.log(rule());
	console.log(`${theme.strong(tint(appName))} ${theme.muted(subtitle)}`);
	console.log(rule());
	console.log(theme.muted(`Store: ${storagePath}`));
	console.log("");
}

/**
 * Emits a one-line aggregate summary of open, completed, and total todo counts.
 *
 * @param todos The current collection to summarize.
 */
function printSummary(todos: Todo[]): void {
	const open = todos.filter((todo) => todo.status === "open").length;
	const done = todos.length - open;
	const summary = [
		`${theme.warning(theme.strong(String(open)))} open`,
		`${theme.success(theme.strong(String(done)))} done`,
		`${theme.primary(theme.strong(String(todos.length)))} total`,
	].join(theme.muted(" | "));
	console.log(summary);
	console.log("");
}

/**
 * Prints the main tabular todo list view, including an empty-state message when
 * no rows are available.
 *
 * @param todos The todos to render in display order.
 */
function renderTodos(todos: Todo[]): void {
	if (todos.length === 0) {
		console.log(
			theme.muted(
				'No todos yet. Add one with: my-todos add "Ship something real"',
			),
		);
		return;
	}

	const titleWidth = Math.min(
		48,
		Math.max(18, ...todos.map((todo) => todo.title.length)),
	);
	const header = [
		pad(theme.muted("ID"), 6),
		pad(theme.muted("STATE"), 10),
		pad(theme.muted("TITLE"), titleWidth + 2),
		pad(theme.muted("AGE"), 10),
		theme.muted("UPDATED"),
	].join(" ");

	console.log(header);
	console.log(theme.muted("-".repeat(Math.max(72, titleWidth + 32))));

	for (const todo of todos) {
		const line = [
			pad(theme.strong(`#${todo.id}`), 6),
			pad(statusBadge(todo.status), 10),
			pad(
				`${todoMarker(todo)} ${truncate(todo.title, titleWidth)}`,
				titleWidth + 2,
			),
			pad(theme.accent(formatAge(todo.createdAt)), 10),
			theme.muted(formatDate(todo.updatedAt)),
		].join(" ");
		console.log(line);
	}
	console.log("");
}

/**
 * Displays a detailed panel for a single todo, including timestamps and its
 * current state, after a mutating command completes.
 *
 * @param todo The todo to spotlight.
 * @param heading The section heading to print above the detail block.
 */
function printTodoSpotlight(todo: Todo, heading: string): void {
	console.log(rule(heading));
	console.log(
		`${theme.strong("Todo")} ${theme.primary(`#${todo.id}`)} ${todoMarker(todo)} ${theme.strong(todo.title)}`,
	);
	console.log(`${theme.muted("State:")} ${statusBadge(todo.status)}`);
	console.log(`${theme.muted("Created:")} ${formatDate(todo.createdAt)}`);
	console.log(`${theme.muted("Updated:")} ${formatDate(todo.updatedAt)}`);
	if (todo.completedAt) {
		console.log(
			`${theme.muted("Completed:")} ${formatDate(todo.completedAt)}`,
		);
	}
	console.log("");
}

/**
 * Creates a new open todo from the provided title fragments, persists it, and
 * prints a confirmation view.
 *
 * @param titleParts The variadic command arguments that make up the todo title.
 * @returns A promise that resolves after the todo is stored and displayed.
 * @throws When the supplied title is empty after trimming.
 */
async function addTodo(titleParts: string[]): Promise<void> {
	const title = titleParts.join(" ").trim();
	if (!title) {
		throw new Error("A todo title is required");
	}

	const store = await readStore();
	const now = new Date().toISOString();
	const todo: Todo = {
		id: nextId(store.todos),
		title,
		status: "open",
		createdAt: now,
		updatedAt: now,
		completedAt: null,
	};
	store.todos.push(todo);
	await writeStore(store);

	printHeader("new signal captured");
	printTodoSpotlight(todo, "ADDED");
	printSummary(store.todos);
}

/**
 * Lists todos using an optional status filter and prints the matching records
 * in a stable, presentation-friendly order.
 *
 * @param filter Optional filter value such as all, open, or done.
 * @returns A promise that resolves after output is written.
 */
async function listTodos(filter = "all"): Promise<void> {
	const store = await readStore();
	const normalized = filter.toLowerCase();
	const visible = store.todos.filter((todo) => {
		if (normalized === "open") {
			return todo.status === "open";
		}
		if (normalized === "done" || normalized === "completed") {
			return todo.status === "done";
		}
		return true;
	});

	printHeader(`viewing ${normalized}`);
	printSummary(store.todos);
	if (normalized !== "all") {
		console.log(theme.muted(`Filter: ${normalized}`));
		console.log("");
	}

	const sorted = [...visible].sort((left, right) => {
		if (left.status !== right.status) {
			return left.status === "open" ? -1 : 1;
		}
		return left.id - right.id;
	});

	renderTodos(sorted);
}

/**
 * Sets a todo to a specific status, updating timestamps and completion metadata
 * in one operation.
 *
 * @param idText The raw todo id supplied by the user.
 * @param status The target status to assign.
 * @returns A promise that resolves after the store is updated and rendered.
 * @throws When the referenced todo id is invalid or missing.
 */
async function updateStatus(idText: string, status: TodoStatus): Promise<void> {
	const store = await readStore();
	const todo = findTodo(store.todos, idText);
	const now = new Date().toISOString();
	todo.status = status;
	todo.updatedAt = now;
	todo.completedAt = status === "done" ? now : null;
	await writeStore(store);

	printHeader(status === "done" ? "mission complete" : "back in motion");
	printTodoSpotlight(todo, status === "done" ? "DONE" : "REOPENED");
	printSummary(store.todos);
}

/**
 * Flips a todo between open and done, reusing the same timestamp rules as the
 * explicit status commands.
 *
 * @param idText The raw todo id supplied by the user.
 * @returns A promise that resolves after the toggle is persisted.
 * @throws When the referenced todo id is invalid or missing.
 */
async function toggleTodo(idText: string): Promise<void> {
	const store = await readStore();
	const todo = findTodo(store.todos, idText);
	const nextStatus: TodoStatus = todo.status === "open" ? "done" : "open";
	const now = new Date().toISOString();
	todo.status = nextStatus;
	todo.updatedAt = now;
	todo.completedAt = nextStatus === "done" ? now : null;
	await writeStore(store);

	printHeader("state flipped");
	printTodoSpotlight(todo, "TOGGLED");
	printSummary(store.todos);
}

/**
 * Deletes a todo permanently from the store and prints the removed record for
 * confirmation.
 *
 * @param idText The raw todo id supplied by the user.
 * @returns A promise that resolves after the todo has been removed.
 * @throws When the referenced todo id is invalid or missing.
 */
async function removeTodo(idText: string): Promise<void> {
	const store = await readStore();
	const todo = findTodo(store.todos, idText);
	store.todos = store.todos.filter((item) => item.id !== todo.id);
	await writeStore(store);

	printHeader("task purged");
	printTodoSpotlight(todo, "REMOVED");
	printSummary(store.todos);
}

/**
 * Removes every completed todo from the store in a single pass and reports how
 * many records were deleted.
 *
 * @returns A promise that resolves after the cleanup operation finishes.
 */
async function clearCompleted(): Promise<void> {
	const store = await readStore();
	const removed = store.todos.filter((todo) => todo.status === "done");
	store.todos = store.todos.filter((todo) => todo.status !== "done");
	await writeStore(store);

	printHeader("cleanup pass");
	console.log(
		`${theme.success(theme.strong(String(removed.length)))} completed todos removed.`,
	);
	console.log("");
	printSummary(store.todos);
}

/**
 * Shows aggregate ratios and a short recent-activity slice so the user can get
 * a quick overview of the current todo state.
 *
 * @returns A promise that resolves after the dashboard is rendered.
 */
async function showStats(): Promise<void> {
	const store = await readStore();
	const open = store.todos.filter((todo) => todo.status === "open");
	const done = store.todos.filter((todo) => todo.status === "done");
	const recent = [...store.todos]
		.sort(
			(left, right) =>
				new Date(right.updatedAt).getTime() -
				new Date(left.updatedAt).getTime(),
		)
		.slice(0, 3);

	printHeader("command center");
	printSummary(store.todos);
	console.log(
		`${theme.muted("Open ratio:")} ${store.todos.length === 0 ? "n/a" : `${Math.round((open.length / store.todos.length) * 100)}%`}`,
	);
	console.log(
		`${theme.muted("Completion ratio:")} ${store.todos.length === 0 ? "n/a" : `${Math.round((done.length / store.todos.length) * 100)}%`}`,
	);
	console.log("");
	console.log(theme.strong("Recently touched"));
	renderTodos(recent);
}

/**
 * Displays the default dashboard shown when the CLI is invoked without an
 * explicit subcommand.
 *
 * @returns A promise that resolves after the dashboard and command hints render.
 */
async function seedDashboard(): Promise<void> {
	await listTodos("all");
	console.log(
		theme.muted(
			"Commands: add, list, done, reopen, toggle, remove, clear-completed, stats",
		),
	);
	console.log("");
}

const program = new Command();

program
	.name("my-todos")
	.description(
		"A color-forward todo CLI that stores tasks in C:/disk-files/coding/storage/my-todos/todos.json",
	)
	.showHelpAfterError()
	.version("1.0.0")
	.configureOutput({
		writeOut: (text) => process.stdout.write(pc.cyan(text)),
		writeErr: (text) => process.stderr.write(pc.red(text)),
		outputError: (text, write) =>
			write(`${pc.red(pc.bold("Error: "))}${text}`),
	});

program
	.command("add")
	.description("Add a new todo")
	.argument("<title...>", "Title for the todo")
	.action(async (title) => addTodo(title));

program
	.command("list")
	.description("List todos")
	.argument("[filter]", "all | open | done", "all")
	.action(async (filter) => listTodos(filter));

program
	.command("done")
	.description("Mark a todo as completed")
	.argument("<id>", "Todo id")
	.action(async (id) => updateStatus(id, "done"));

program
	.command("reopen")
	.description("Reopen a completed todo")
	.argument("<id>", "Todo id")
	.action(async (id) => updateStatus(id, "open"));

program
	.command("toggle")
	.description("Toggle a todo between open and done")
	.argument("<id>", "Todo id")
	.action(async (id) => toggleTodo(id));

program
	.command("remove")
	.description("Remove a todo permanently")
	.argument("<id>", "Todo id")
	.action(async (id) => removeTodo(id));

program
	.command("clear-completed")
	.description("Remove every completed todo")
	.action(async () => clearCompleted());

program
	.command("stats")
	.description("Show summary metrics and recent activity")
	.action(async () => showStats());

if (process.argv.length <= 2) {
	await seedDashboard();
} else {
	try {
		await program.parseAsync(process.argv);
	} catch (error) {
		const message = error instanceof Error ? error.message : String(error);
		console.error(pc.red(pc.bold(`Fatal: ${message}`)));
		process.exitCode = 1;
	}
}
