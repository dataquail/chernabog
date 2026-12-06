# The TypeScript recipes a repo copied

These are the last TypeScript recipes `@chernabog/recipes` shipped. From #825 on, its recipes are organisms (`packages/recipes/documents/`). A repo that copied one of these still holds its own copy and runs it, and the SDK keeps every function they call.

The tests here use them for two things:

- the parity tests (`*-organism.test.ts`), which show that an organism runs each scenario as its recipe did;
- the tests of the recipes' own park sites in a CI job (`*-ci.test.ts`), and their sabotage forms.

Keep them as they are: they stand for files in repos that chernabog no longer updates.
