import {
  BaseTreeDataProvider,
  defineCommandContract,
  defineModule,
  serviceToken,
  withPagination,
  type TreeItemData,
} from '@kkdev92/vscode-ext-kit';

const PAGE = 200;

export const ShowMore = defineCommandContract({ id: 'sample.showMore', title: 'Show More' });

class Results extends BaseTreeDataProvider<TreeItemData> {
  #rows: TreeItemData[] = [];
  #shown = PAGE;

  show(paths: readonly string[]): void {
    this.#rows = paths.map((path) => ({ id: path, label: path }));
    this.#shown = PAGE;
    this.refresh();
  }

  showMore(): void {
    this.#shown += PAGE;
    this.refresh();
  }

  getRoots(): TreeItemData[] {
    // When there are more rows than that, one more is added that runs the command.
    return withPagination(this.#rows, this.#shown, {
      label: `Show more (${String(this.#rows.length - this.#shown)} left)`,
      command: { command: ShowMore.descriptor.id, title: 'Show More' },
    });
  }

  getChildrenOf(): TreeItemData[] {
    return [];
  }
}

const ResultRows = serviceToken<Results>('sample.resultRows');

export const resultsModule = defineModule('results', (module) => {
  module.services.singleton(ResultRows, () => new Results());

  module.treeViews.add({
    id: 'sample.results',
    inject: { rows: ResultRows },
    resolveProvider: ({ rows }) => rows,
  });

  module.commands.handle(ShowMore, {
    inject: { rows: ResultRows },
    execute: (_context, _args, { rows }) => {
      rows.showMore();
    },
  });
});
