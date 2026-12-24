// @vitest-environment happy-dom
import { cleanup, render, screen } from "@testing-library/react";
import { userEvent } from "@testing-library/user-event";
import { afterEach, describe, expect, it } from "vitest";
import { Search } from "../src/components/search";

afterEach(cleanup);

const project = { model: { modules: [], symbols: [], endpoints: [] } } as never;

describe("search shortcuts", () => {
  for (const [name, keys] of [
    ["/", "/"],
    ["Ctrl+K", "{Control>}k{/Control}"],
  ] as const) {
    it(`R1: ${name} opens it with the focus on a checkbox, where nothing is being typed`, async () => {
      render(
        <>
          <input type="checkbox" aria-label="incluir" />
          <Search project={project} />
        </>,
      );
      screen.getByRole("checkbox").focus();
      await userEvent.keyboard(keys);
      expect(await screen.findByRole("combobox")).toBeTruthy();
    });
  }

  it("R1: / typed in a text field does not open it", async () => {
    render(
      <>
        <input type="text" aria-label="campo" />
        <Search project={project} />
      </>,
    );
    screen.getByRole("textbox").focus();
    await userEvent.keyboard("/");
    expect(screen.queryByRole("dialog")).toBeNull();
  });
});
