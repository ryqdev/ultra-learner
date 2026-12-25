import { describe, expect, test } from "bun:test";

import { activationPath, keepOnlyActivationPath, type ActivationNode } from "../src/lib/activation.ts";

class FakeNode implements ActivationNode<FakeNode> {
  public parentElement: FakeNode | null = null;
  public childNodes: FakeNode[] = [];
  public moves = 0;

  public constructor(public readonly name: string, children: FakeNode[] = []) {
    for (const child of children) {
      child.parentElement = this;
      this.childNodes.push(child);
    }
  }

  public remove(): void {
    const parent = this.parentElement;
    if (!parent) return;
    parent.childNodes = parent.childNodes.filter((child) => child !== this);
    this.parentElement = null;
    this.moves += 1;
  }

  public append(node: FakeNode): void {
    node.remove();
    node.parentElement = this;
    this.childNodes.push(node);
  }

  public outline(): string {
    return this.childNodes.length === 0
      ? this.name
      : `${this.name}(${this.childNodes.map((child) => child.outline()).join(",")})`;
  }
}

function renderedPage() {
  const clicked = new FakeNode("span", [new FakeNode("text")]);
  const textLayer = new FakeNode("textLayer", [new FakeNode("before"), clicked, new FakeNode("after")]);
  const surface = new FakeNode("surface", [
    new FakeNode("canvas"),
    textLayer,
    new FakeNode("annotationLayer", [new FakeNode("link")]),
  ]);
  const frame = new FakeNode("frame", [new FakeNode("placeholder"), surface]);
  return { clicked, textLayer, surface, frame };
}

describe("released page activation path", () => {
  test("keeps the clicked node attached to its page while dropping everything else", () => {
    const { clicked, textLayer, surface, frame } = renderedPage();
    const path = activationPath(surface, clicked);

    expect(path).toEqual([clicked, textLayer, surface]);
    keepOnlyActivationPath(path!);

    expect(frame.outline()).toBe("frame(placeholder,surface(textLayer(span)))");
    expect(textLayer.moves).toBe(0);
  });

  test("rejoins a clicked node that the page teardown already detached", () => {
    const { clicked, textLayer, surface, frame } = renderedPage();
    const path = activationPath(surface, clicked)!;
    for (const child of [...textLayer.childNodes]) child.remove();

    keepOnlyActivationPath(path);

    expect(frame.outline()).toBe("frame(placeholder,surface(textLayer(span)))");
    expect(clicked.parentElement).toBe(textLayer);
  });

  test("empties a page whose own surface was the clicked node", () => {
    const { surface } = renderedPage();

    keepOnlyActivationPath(activationPath(surface, surface)!);

    expect(surface.outline()).toBe("surface");
  });

  test("finds no path when the click landed outside the page", () => {
    const { surface } = renderedPage();
    const toolbarButton = new FakeNode("button");
    new FakeNode("toolbar", [toolbarButton]);

    expect(activationPath(surface, toolbarButton)).toBeNull();
  });
});
