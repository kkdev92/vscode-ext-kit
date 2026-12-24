import {
  defineCommandContract,
  defineModule,
  inputStep,
  quickpickStep,
  toPickItem,
} from '@kkdev92/vscode-ext-kit';

type Kind = 'feature' | 'fix';

export const NewBranch = defineCommandContract({ id: 'sample.newBranch', title: 'New Branch' });

export const branchModule = defineModule('branch', (module) => {
  module.commands.handle(NewBranch, async (context) => {
    const answers = await context.ask
      .wizard()
      .step(
        'kind',
        quickpickStep({
          placeholder: 'What is the branch for?',
          items: () => [
            toPickItem<Kind>('feature', { label: 'Feature' }),
            toPickItem<Kind>('fix', { label: 'Fix' }),
          ],
        })
      )
      // Asked about a fix only, so in the type of the answers it can be missing.
      .optionalStep('issue', inputStep({ prompt: 'Number of the issue' }), {
        skip: ({ kind }) => kind !== 'fix',
      })
      .step(
        'name',
        inputStep({
          prompt: 'Name of the branch',
          // A step knows the answers before it.
          value: ({ kind, issue }) => (issue === undefined ? `${kind}/` : `${kind}/${issue}-`),
          // The cursor goes to the end. All of it is selected otherwise, and typing replaces it.
          valueSelection: (name) => [name.length, name.length],
          validate: (name) =>
            name.includes(' ') ? 'A branch has no space in its name.' : undefined,
        })
      )
      .run({ title: 'New Branch', signal: context.signal });

    // Escape, on whichever step. `answers.error` has the step and what was answered before it.
    if (!answers.ok) {
      return;
    }
    context.logger.info('new branch', { name: answers.value.name });
  });
});
