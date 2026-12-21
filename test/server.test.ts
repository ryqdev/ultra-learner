import { afterEach, describe, expect, spyOn, test } from "bun:test";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import path from "node:path";

import { createAppServer, resolveContainedPath } from "../src/server.ts";
import { THEME_STORAGE_KEY } from "../src/lib/theme.ts";

let server: ReturnType<typeof createAppServer> | undefined;
const sessionRoots: string[] = [];

afterEach(async () => {
  server?.stop(true);
  server = undefined;
  await Promise.all(sessionRoots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});

async function sessionRoot(): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), "ultra-learner-server-"));
  sessionRoots.push(root);
  return root;
}

/** Create a minimal application root whose browser entry the test controls. */
async function applicationRoot(entrySource: string): Promise<{ root: string; entry: string }> {
  const root = await sessionRoot();
  await mkdir(join(root, "public"));
  await mkdir(join(root, "src", "web"), { recursive: true });
  const entry = join(root, "src", "web", "app.ts");
  await writeFile(entry, entrySource);
  return { root, entry };
}

describe("web server", () => {
  test("serves the application and health endpoint", async () => {
    server = createAppServer({ port: 0, development: false, sessionRoot: await sessionRoot() });

    const pageResponse = await fetch(server.url);
    const page = await pageResponse.text();
    expect(pageResponse.status).toBe(200);
    expect(pageResponse.headers.get("content-type")).toContain("text/html");
    expect(page).toContain("Ultra Learner");
    for (const removedCopy of [
      "A focused space for deep reading",
      "Bring your PDF into a quiet, considered reading space",
      "Not ready with a PDF?",
      "Local library",
      "On this device",
      "Built for curious minds.",
      "Your files stay local.",
      "Read with intention",
      ">Workspace<",
      'id="topbar-title">Library',
      "Make every page",
    ]) {
      expect(page).not.toContain(removedCopy);
    }
    expect(page).not.toContain('id="sample-button"');
    expect(page).not.toContain('id="site-footer"');
    expect(page).toContain("Choose PDF");
    expect(page).toContain('class="reader-view" id="reader-view"');
    // The page applies the theme itself before the bundle loads; both must use one storage key.
    expect(page).toContain(`localStorage.getItem("${THEME_STORAGE_KEY}")`);
    expect(page.indexOf("localStorage.getItem")).toBeLessThan(page.indexOf('id="app-shell"'));
    expect(page).toContain('id="theme-button"');
    expect(page).toContain('id="reader-theme-button"');
    // The reader has no AI Guide: no panel, no toolbar trigger, no model settings.
    for (const removedControl of [
      'id="chat-panel"',
      'id="chat-toggle"',
      'id="chat-config-form"',
      'id="chat-resize-handle"',
      "Model configuration",
    ]) {
      expect(page).not.toContain(removedControl);
    }
    // Controls the simplified interface no longer offers.
    for (const removedControl of [
      'id="topbar-title"',
      'id="sidebar-library"',
      'id="sidebar-refresh"',
      'id="history-count"',
      'id="app-sidebar-collapse"',
      'id="previous-page"',
      'id="next-page"',
      'id="progress-bar"',
    ]) {
      expect(page).not.toContain(removedControl);
    }
    expect(page).toContain('id="page-input"');
    expect(page).toContain('id="progress-label"');
    expect(page).not.toContain('id="new-session-button"');
    expect(page).not.toContain('id="new-file-button"');
    expect(page).not.toContain('id="sidebar-new-chat"');
    expect(page).not.toContain('id="chat-message-list"');
    expect(page).not.toContain('id="chat-composer"');
    expect(page).not.toContain('id="chat-selection-card"');
    expect(page).not.toContain("Study companion");
    expect(page).not.toContain("Ask this PDF");
    expect(page).not.toContain("Ask the page.");
    expect(page).toContain('class="page-stack" id="page-stack"');
    expect(page).toContain('class="reader-scroll" id="reader-scroll"');
    expect(page).toContain('class="reader-toolbar" id="reader-toolbar"');
    // The way back to the Library is named on screen, not left to an icon.
    const libraryButton = page.match(/<button[^>]*id="reader-library"[^>]*>([\s\S]*?)<\/button>/)?.[1] ?? "";
    expect(libraryButton.replace(/<[^>]*>/g, "").trim()).toBe("Library");
    // The Pages toggle reports the rail it opens, which starts closed until a document is shown.
    expect(page).toMatch(/id="sidebar-toggle"[^>]*aria-controls="reader-sidebar"[^>]*aria-expanded="false"/);
    // Reading keeps every saved PDF a click away in a strip that starts with covers alone.
    expect(page).toMatch(/<nav class="recents-strip" id="recents-strip" aria-label="Recent PDFs">/);
    expect(page).toMatch(/id="recents-strip-toggle"[^>]*aria-controls="recents-strip"[^>]*aria-expanded="false"/);
    expect(page).toContain('id="recents-strip-list"');
    expect(page).toMatch(/id="recents-strip-open"[^>]*aria-label="Open a PDF"/);
    expect(page).not.toContain('class="keyboard-hint"');
    expect(page).not.toContain("j/k scroll");
    expect(page).not.toContain('id="document-meta"');
    expect(page).toContain('id="app-sidebar"');
    expect(page).toContain('id="app-sidebar-toggle"');
    expect(page).not.toContain('id="sidebar-open-pdf"');
    expect(page).not.toContain(">Open PDF<");
    expect(page).toContain('id="history-list"');
    expect(page).toContain('id="session-delete-dialog"');
    expect(page).toContain('aria-labelledby="session-delete-title"');
    expect(page).toContain('id="session-delete-filename"');
    expect(page).toContain('id="session-delete-cancel" type="button"');
    expect(page).toContain('id="session-delete-confirm" type="button"');
    expect(page).toContain("~/.ultra-learner");
    expect(page).not.toContain('id="annotation-layer"');
    expect(page).toContain('/assets/pdf_viewer.css');
    expect(page).toContain('class="loader" aria-hidden="true"');
    expect(page).toContain('class="sr-only" id="loading-detail"');
    expect(page).not.toContain("Preparing your reading space");

    const healthResponse = await fetch(new URL("/health", server.url));
    expect(await healthResponse.json()).toEqual({ status: "ok" });
  });

  test("builds the browser entry and rejects unsupported methods", async () => {
    server = createAppServer({ port: 0, development: false, sessionRoot: await sessionRoot() });

    const appResponse = await fetch(new URL("/assets/app.js", server.url));
    expect(appResponse.status).toBe(200);
    expect(appResponse.headers.get("content-type")).toContain("text/javascript");
    const app = await appResponse.text();
    expect(app.length).toBeGreaterThan(100_000);
    expect(app).toContain("core-js");
    expect(app).not.toContain("Your uploaded PDFs will appear here.");

    const postResponse = await fetch(server.url, { method: "POST" });
    expect(postResponse.status).toBe(405);

    // The model routes are gone, so a POST falls through to the static handler like any unknown path.
    for (const removedRoute of ["/api/chat/models", "/api/chat/test", "/api/chat/completions"]) {
      const response = await fetch(new URL(removedRoute, server.url), {
        method: "POST",
        headers: { Authorization: "Bearer secret", "Content-Type": "application/json" },
        body: JSON.stringify({ baseUrl: "https://provider.example/v1", model: "m" }),
      });
      expect(response.status).toBe(405);
    }
  });

  test("builds the browser bundle once unless development mode is requested", async () => {
    const { root, entry } = await applicationRoot('console.log("first build");\n');
    const bundle = async (): Promise<string> => (await fetch(new URL("/assets/app.js", server!.url))).text();

    const environment = Bun.env.NODE_ENV;
    Bun.env.NODE_ENV = "production";
    try {
      server = createAppServer({ port: 0, root, sessionRoot: await sessionRoot() });
    } finally {
      // Assigning undefined would store the string "undefined".
      if (environment === undefined) delete Bun.env.NODE_ENV;
      else Bun.env.NODE_ENV = environment;
    }
    expect(server.development).toBe(false);
    expect(await bundle()).toContain("first build");
    await writeFile(entry, 'console.log("second build");\n');
    expect(await bundle()).toContain("first build");

    server.stop(true);
    server = createAppServer({ port: 0, root, development: true, sessionRoot: await sessionRoot() });
    expect(await bundle()).toContain("second build");
    await writeFile(entry, 'console.log("third build");\n');
    expect(await bundle()).toContain("third build");
  });

  test("reports a failed browser build plainly and recovers once the source is fixed", async () => {
    const { root, entry } = await applicationRoot("const = ;\n");
    const logged = spyOn(console, "error").mockImplementation(() => {});
    try {
      server = createAppServer({ port: 0, root, sessionRoot: await sessionRoot() });
      const failed = await fetch(new URL("/assets/app.js", server.url));
      expect(failed.status).toBe(500);
      expect(await failed.text()).toBe("Unable to build the reader");
      expect(logged).toHaveBeenCalled();

      await writeFile(entry, 'console.log("repaired");\n');
      const repaired = await fetch(new URL("/assets/app.js", server.url));
      expect(repaired.status).toBe(200);
      expect(await repaired.text()).toContain("repaired");
    } finally {
      logged.mockRestore();
    }
  });

  test("does not expose files outside the public directory", async () => {
    server = createAppServer({ port: 0, development: false, sessionRoot: await sessionRoot() });
    const response = await fetch(new URL("/../package.json", server.url));
    expect(response.status).toBe(404);
  });

  test("contains static paths using the platform's own separators", () => {
    expect(resolveContainedPath("/srv/public", "/index.html", path.posix)).toBe("/srv/public/index.html");
    expect(resolveContainedPath("/srv/public", "/", path.posix)).toBeUndefined();
    expect(resolveContainedPath("/srv/public", "/%E0%A4%A", path.posix)).toBeUndefined();
    expect(resolveContainedPath("C:\\app\\public", "/index.html", path.win32)).toBe("C:\\app\\public\\index.html");
    expect(resolveContainedPath("C:\\app\\public", "/fonts/a.woff2", path.win32)).toBe("C:\\app\\public\\fonts\\a.woff2");
    for (const escape of ["/../package.json", "/..%5C..%5Csecret.txt", "/%2E%2E/%2E%2E/secret.txt"]) {
      const resolved = resolveContainedPath("C:\\app\\public", escape, path.win32);
      expect(resolved === undefined || resolved.startsWith("C:\\app\\public\\")).toBe(true);
    }
  });

  test("answers only requests addressed to a local or explicitly allowed host", async () => {
    server = createAppServer({ port: 0, development: false, sessionRoot: await sessionRoot() });
    const sessions = new URL("/api/sessions", server.url);

    // A rebound DNS name reaches the loopback socket but still names the attacker's host.
    const rebound = await fetch(sessions, { headers: { Host: `attacker.example:${server.port}` } });
    expect(rebound.status).toBe(403);
    expect(await rebound.text()).not.toContain("sessions");
    expect((await fetch(new URL("/", server.url), { headers: { Host: "attacker.example" } })).status).toBe(403);

    for (const host of [`127.0.0.1:${server.port}`, `localhost:${server.port}`, `LOCALHOST:${server.port}`, `[::1]:${server.port}`]) {
      expect((await fetch(sessions, { headers: { Host: host } })).status).toBe(200);
    }

    server.stop(true);
    server = createAppServer({
      port: 0,
      development: false,
      sessionRoot: await sessionRoot(),
      allowedHosts: ["reader.internal"],
    });
    const allowed = await fetch(new URL("/health", server.url), { headers: { Host: `reader.internal:${server.port}` } });
    expect(allowed.status).toBe(200);
    expect((await fetch(new URL("/health", server.url), { headers: { Host: "other.internal" } })).status).toBe(403);
  });

  test("serves PDF worker resources with browser-safe content types", async () => {
    server = createAppServer({ port: 0, development: false, sessionRoot: await sessionRoot() });

    const workerResponse = await fetch(new URL("/assets/pdf.worker.mjs", server.url));
    expect(workerResponse.status).toBe(200);
    expect(workerResponse.headers.get("content-type")).toContain("text/javascript");
    expect(await workerResponse.text()).toContain("core-js");

    const wasmResponse = await fetch(new URL("/assets/wasm/openjpeg.wasm", server.url));
    expect(wasmResponse.status).toBe(200);
    expect(wasmResponse.headers.get("content-type")).toBe("application/wasm");

    const viewerStylesResponse = await fetch(new URL("/assets/pdf_viewer.css", server.url));
    expect(viewerStylesResponse.status).toBe(200);
    expect(viewerStylesResponse.headers.get("content-type")).toContain("text/css");

    const annotationIconResponse = await fetch(new URL("/assets/images/annotation-note.svg", server.url));
    expect(annotationIconResponse.status).toBe(200);
    expect(annotationIconResponse.headers.get("content-type")).toBe("image/svg+xml");
  });

  test("persists uploaded PDFs as sessions and serves their history", async () => {
    server = createAppServer({ port: 0, development: false, sessionRoot: await sessionRoot() });
    const pdf = new TextEncoder().encode("%PDF-1.7\nserver session fixture\n%%EOF\n");

    const createResponse = await fetch(new URL("/api/sessions", server.url), {
      method: "POST",
      headers: {
        "Content-Type": "application/pdf",
        "X-Ultra-Learner-Filename": encodeURIComponent("课程笔记.pdf"),
      },
      body: pdf,
    });
    expect(createResponse.status).toBe(201);
    const created = (await createResponse.json()).session as {
      id: string;
      filename: string;
      fileSize: number;
      createdAt: string;
    };
    expect(created.filename).toBe("课程笔记.pdf");
    expect(created.fileSize).toBe(pdf.byteLength);

    // The same document under a name with stray whitespace is still that document.
    const paddedResponse = await fetch(new URL("/api/sessions", server.url), {
      method: "POST",
      headers: { "X-Ultra-Learner-Filename": encodeURIComponent("  课程笔记.pdf\u00a0") },
      body: pdf,
    });
    expect(paddedResponse.status).toBe(200);
    expect(await paddedResponse.json()).toEqual({ session: created });

    const repeatedResponse = await fetch(new URL("/api/sessions", server.url), {
      method: "POST",
      headers: { "X-Ultra-Learner-Filename": encodeURIComponent("课程笔记.pdf") },
      body: pdf,
    });
    expect(repeatedResponse.status).toBe(200);
    expect(await repeatedResponse.json()).toEqual({ session: created });

    const listResponse = await fetch(new URL("/api/sessions", server.url));
    expect(listResponse.status).toBe(200);
    expect(await listResponse.json()).toEqual({ sessions: [created] });

    const documentResponse = await fetch(new URL(`/api/sessions/${created.id}/document`, server.url));
    expect(documentResponse.status).toBe(200);
    expect(documentResponse.headers.get("content-type")).toBe("application/pdf");
    expect(new Uint8Array(await documentResponse.arrayBuffer())).toEqual(pdf);

    const deleteResponse = await fetch(new URL(`/api/sessions/${created.id}`, server.url), { method: "DELETE" });
    expect(deleteResponse.status).toBe(204);

    const emptyListResponse = await fetch(new URL("/api/sessions", server.url));
    expect(await emptyListResponse.json()).toEqual({ sessions: [] });
    expect((await fetch(new URL(`/api/sessions/${created.id}/document`, server.url))).status).toBe(404);
    expect((await fetch(new URL(`/api/sessions/${created.id}`, server.url), { method: "DELETE" })).status).toBe(404);
  });

  test("stores and returns the last page of a session", async () => {
    server = createAppServer({ port: 0, development: false, sessionRoot: await sessionRoot() });
    const pdf = new TextEncoder().encode("%PDF-1.7\nreading position fixture\n%%EOF\n");
    const created = (await (await fetch(new URL("/api/sessions", server.url), {
      method: "POST",
      headers: { "X-Ultra-Learner-Filename": "notes.pdf" },
      body: pdf,
    })).json()).session as { id: string };
    const progressUrl = new URL(`/api/sessions/${created.id}/progress`, server.url);
    const put = (body: string, url = progressUrl): Promise<Response> =>
      fetch(url, { method: "PUT", headers: { "Content-Type": "application/json" }, body });

    const saved = await put(JSON.stringify({ page: 9 }));
    expect(saved.status).toBe(204);
    expect(await (await fetch(new URL("/api/sessions", server.url))).json())
      .toEqual({ sessions: [{ ...created, lastPage: 9 }] });

    // A numbered update that arrives after a newer one from the same page is accepted but not applied.
    const recordedAt = Date.now();
    expect((await put(JSON.stringify({ page: 12, writer: "tab-1", sequence: 2, recordedAt }))).status).toBe(204);
    expect((await put(JSON.stringify({ page: 11, writer: "tab-1", sequence: 1, recordedAt }))).status).toBe(204);
    expect(await (await fetch(new URL("/api/sessions", server.url))).json())
      .toEqual({ sessions: [{ ...created, lastPage: 12 }] });
    expect((await put(JSON.stringify({ page: 9, writer: "tab-2", sequence: 1, recordedAt }))).status).toBe(204);
    const unordered = await put(JSON.stringify({ page: 9, writer: "tab-2", sequence: 2 }));
    expect(unordered.status).toBe(400);

    const invalid = await put(JSON.stringify({ page: 0 }));
    expect(invalid.status).toBe(400);
    expect(await invalid.json()).toEqual({
      error: { message: "The reading position must be a page number of 1 or more." },
    });
    expect((await put("not json")).status).toBe(400);
    expect((await put(JSON.stringify({ page: 2 }), new URL("/api/sessions/missing/progress", server.url))).status)
      .toBe(404);
    expect((await put(JSON.stringify({ page: 2 }), new URL("/api/sessions/%2E%2E%2Fsecret/progress", server.url))).status)
      .toBe(404);

    const wrongMethod = await fetch(progressUrl, { method: "POST", body: "{}" });
    expect(wrongMethod.status).toBe(405);
    expect(wrongMethod.headers.get("allow")).toBe("PUT");
    expect(await (await fetch(new URL("/api/sessions", server.url))).json())
      .toEqual({ sessions: [{ ...created, lastPage: 9 }] });
  });

  test("stores and serves a session's first-page cover", async () => {
    server = createAppServer({ port: 0, development: false, sessionRoot: await sessionRoot() });
    const pdf = new TextEncoder().encode("%PDF-1.7\ncover fixture\n%%EOF\n");
    const created = (await (await fetch(new URL("/api/sessions", server.url), {
      method: "POST",
      headers: { "X-Ultra-Learner-Filename": "notes.pdf" },
      body: pdf,
    })).json()).session as { id: string };
    const coverUrl = new URL(`/api/sessions/${created.id}/cover`, server.url);
    const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 7, 7, 7]);
    const put = (body: BodyInit, url = coverUrl): Promise<Response> =>
      fetch(url, { method: "PUT", headers: { "Content-Type": "image/png" }, body });

    expect((await fetch(coverUrl)).status).toBe(404);
    expect((await put(png)).status).toBe(204);
    expect(await (await fetch(new URL("/api/sessions", server.url))).json())
      .toEqual({ sessions: [{ ...created, hasCover: true }] });

    const served = await fetch(coverUrl);
    expect(served.status).toBe(200);
    expect(served.headers.get("content-type")).toBe("image/png");
    expect(served.headers.get("x-content-type-options")).toBe("nosniff");
    expect(new Uint8Array(await served.arrayBuffer())).toEqual(png);

    const notPng = await put("<svg onload=alert(1)>");
    expect(notPng.status).toBe(400);
    expect(await notPng.json()).toEqual({ error: { message: "The cover image must be a PNG." } });
    const tooLarge = await put(new Uint8Array(256 * 1024 + 1));
    expect(tooLarge.status).toBe(413);
    expect(await tooLarge.json()).toEqual({ error: { message: "The cover image is too large." } });
    expect((await put(png, new URL("/api/sessions/missing/cover", server.url))).status).toBe(404);
    expect((await put(png, new URL("/api/sessions/%2E%2E%2Fsecret/cover", server.url))).status).toBe(404);
    expect((await fetch(new URL("/api/sessions/%E0%A4%A/cover", server.url))).status).toBe(404);

    const wrongMethod = await fetch(coverUrl, { method: "POST", body: png });
    expect(wrongMethod.status).toBe(405);
    expect(wrongMethod.headers.get("allow")).toBe("GET, HEAD, PUT");
    expect(new Uint8Array(await (await fetch(coverUrl)).arrayBuffer())).toEqual(png);

    expect((await fetch(new URL(`/api/sessions/${created.id}`, server.url), { method: "DELETE" })).status).toBe(204);
    expect((await fetch(coverUrl)).status).toBe(404);
  });

  test("serves part of a stored document when asked for a byte range", async () => {
    server = createAppServer({ port: 0, development: false, sessionRoot: await sessionRoot() });
    const pdf = new TextEncoder().encode(`%PDF-1.7\n${"range fixture ".repeat(64)}\n%%EOF\n`);
    const created = (await (await fetch(new URL("/api/sessions", server.url), {
      method: "POST",
      headers: { "X-Ultra-Learner-Filename": "notes.pdf" },
      body: pdf,
    })).json()).session as { id: string };
    const documentUrl = new URL(`/api/sessions/${created.id}/document`, server.url);

    // PDF.js reads a cover's first page in parts only when the whole-file reply says it may.
    const whole = await fetch(documentUrl);
    expect(whole.headers.get("accept-ranges")).toBe("bytes");
    expect(new Uint8Array(await whole.arrayBuffer())).toEqual(pdf);

    const part = await fetch(documentUrl, { headers: { Range: "bytes=100-199" } });
    expect(part.status).toBe(206);
    expect(part.headers.get("content-range")).toBe(`bytes 100-199/${pdf.byteLength}`);
    expect(new Uint8Array(await part.arrayBuffer())).toEqual(pdf.subarray(100, 200));
  });

  test("answers a large upload that is not a PDF with its reason", async () => {
    server = createAppServer({ port: 0, development: false, sessionRoot: await sessionRoot() });
    // The store stops reading after the first kilobyte; the client must still receive the reply.
    const response = await fetch(new URL("/api/sessions", server.url), {
      method: "POST",
      headers: { "X-Ultra-Learner-Filename": "notes.pdf" },
      body: new Uint8Array(8 * 1024 * 1024),
    });
    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({
      error: { message: "The uploaded file does not contain a PDF header." },
    });
    expect(await (await fetch(new URL("/api/sessions", server.url))).json()).toEqual({ sessions: [] });
  });

  test("rejects malformed session uploads and inaccessible documents", async () => {
    server = createAppServer({ port: 0, development: false, sessionRoot: await sessionRoot() });

    const emptyResponse = await fetch(new URL("/api/sessions", server.url), {
      method: "POST",
      headers: { "X-Ultra-Learner-Filename": encodeURIComponent("notes.pdf") },
    });
    expect(emptyResponse.status).toBe(400);
    expect(await emptyResponse.json()).toEqual({ error: { message: "That PDF is empty." } });

    const blankNameResponse = await fetch(new URL("/api/sessions", server.url), {
      method: "POST",
      headers: { "X-Ultra-Learner-Filename": encodeURIComponent("   ") },
      body: "%PDF-1.7\n",
    });
    expect(blankNameResponse.status).toBe(400);

    const unnamedResponse = await fetch(new URL("/api/sessions", server.url), { method: "POST", body: "%PDF-1.7\n" });
    expect(unnamedResponse.status).toBe(400);
    expect(await unnamedResponse.json()).toEqual({ error: { message: "The PDF filename is invalid." } });

    const invalidResponse = await fetch(new URL("/api/sessions", server.url), {
      method: "POST",
      headers: { "X-Ultra-Learner-Filename": encodeURIComponent("notes.pdf") },
      body: "not a PDF",
    });
    expect(invalidResponse.status).toBe(400);
    expect(await invalidResponse.json()).toEqual({
      error: { message: "The uploaded file does not contain a PDF header." },
    });

    const missingResponse = await fetch(new URL("/api/sessions/missing/document", server.url));
    expect(missingResponse.status).toBe(404);

    const traversalResponse = await fetch(new URL("/api/sessions/%2E%2E%2Fsecret/document", server.url));
    expect(traversalResponse.status).toBe(404);

    const traversalDeleteResponse = await fetch(new URL("/api/sessions/%2E%2E%2Fsecret", server.url), {
      method: "DELETE",
    });
    expect(traversalDeleteResponse.status).toBe(404);
  });
});
