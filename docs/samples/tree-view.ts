import {
  defineCommandContract,
  defineModule,
  defineTreeView,
  serviceToken,
  SimpleTreeDataProvider,
  type ManagedTreeView,
  type TreeItemData,
} from '@kkdev92/vscode-ext-kit';

interface Task extends TreeItemData {
  children?: Task[];
}

class Tasks extends SimpleTreeDataProvider<Task> {}

// The type of a row is given here once. The provider, the row that `reveal`
// takes and the rows in `selection` are all held to it.
const TaskList = defineTreeView<Task>({ id: 'sample.tasks', canSelectMany: true });

const TaskRows = serviceToken<Tasks>('sample.taskRows');

export const AddTask = defineCommandContract<readonly [], void>({ id: 'sample.addTask' });
export const FinishTasks = defineCommandContract<readonly [], void>({ id: 'sample.finishTasks' });

function showCount(tasks: Tasks, list: ManagedTreeView<Task>): void {
  const open = tasks.getRoots().length;
  // `null` takes the number off the icon again. A field left out stays as it is.
  list.patch({ badge: open === 0 ? null : { value: open, tooltip: `${String(open)} open` } });
}

export const tasksModule = defineModule('tasks', (module) => {
  module.services.singleton(TaskRows, () => new Tasks());

  module.treeViews.add(TaskList, {
    inject: { tasks: TaskRows },
    provider: ({ tasks }) => tasks,
  });

  module.commands.handle(AddTask, {
    inject: { tasks: TaskRows, list: TaskList.token },
    execute: async (context, _args, { tasks, list }) => {
      const label = await context.ask.text({ prompt: 'What is there to do?' });
      if (label === undefined) {
        return;
      }
      const task: Task = { id: label, label };
      tasks.addItem(task);
      showCount(tasks, list);
      // Opens the view if it is closed, and goes to the row.
      await list.reveal(task, { focus: true });
    },
  });

  module.commands.handle(FinishTasks, {
    inject: { tasks: TaskRows, list: TaskList.token },
    execute: (_context, _args, { tasks, list }) => {
      for (const task of list.selection) {
        tasks.removeItem(task.id);
      }
      showCount(tasks, list);
    },
  });
});
