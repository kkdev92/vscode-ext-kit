import {
  defineCommandContract,
  defineModule,
  defineWebviewView,
  serviceToken,
  type ManagedWebview,
  type ManagedWebviewView,
  type WebviewRpcSchema,
} from '@kkdev92/vscode-ext-kit';

/** What the page and the extension say to each other. */
interface TaskSchema extends WebviewRpcSchema {
  hostRequests: { list: { params: undefined; result: readonly string[] } };
  hostEvents: { changed: readonly string[] };
}

export const TaskView = defineWebviewView<TaskSchema>({
  id: 'sample.tasks',
  enableScripts: true,
});

/** The open tasks, and the view that lists them. */
class TaskList {
  readonly #view: ManagedWebviewView<TaskSchema>;
  #tasks: readonly string[] = [];

  constructor(view: ManagedWebviewView<TaskSchema>) {
    this.#view = view;
  }

  /** Fills the view in, the first time and after the user took it away. */
  async fill(content: ManagedWebview<TaskSchema>): Promise<void> {
    // The page asks for what there is once its script runs.
    content.rpc.onRequest('list', () => this.#tasks);
    await content.setHtmlFromTemplate('media/tasks.html', { cspSource: content.cspSource });
  }

  add(task: string): void {
    this.#tasks = [...this.#tasks, task];
    // There is nobody to tell while the view has no content, and no need to.
    this.#view.current?.rpc.emit('changed', this.#tasks);
    // This is kept until there is a view to show it.
    const count = this.#tasks.length;
    this.#view.patch({ badge: { value: count, tooltip: `${String(count)} open tasks` } });
  }
}

const Tasks = serviceToken<TaskList>('sample.taskList');

export const AddTask = defineCommandContract<readonly [task: string], void>({
  id: 'sample.addTask',
});

export const tasksModule = defineModule('tasks', (module) => {
  // The service that fills the view in is given that same view.
  module.services.singleton(Tasks, {
    inject: { view: TaskView.token },
    create: ({ view }) => new TaskList(view),
  });
  module.webviews.addView(TaskView, {
    inject: { tasks: Tasks },
    resolve: (content, { tasks }) => tasks.fill(content),
  });

  module.commands.handle(AddTask, {
    inject: { tasks: Tasks, view: TaskView.token },
    execute: async (_context, [task], { tasks, view }) => {
      tasks.add(task);
      // Opens the view if the user has not, and leaves the focus where it is.
      await view.show({ preserveFocus: true });
    },
  });
});
