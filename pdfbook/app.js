(function () {
  "use strict";

  const CONFIG_URL = "/api/manual/config";
  const DFLIP_ROOT = "./vendor/dearflip/dflip/";
  const DEFAULT_RESTRICTION = Object.freeze({
    title: "禁止访问",
    message: "此页内容仅向获得授权的档案人员开放。",
    code: "CLEARANCE REQUIRED",
    accent: "#ff3b4f",
    warning: "#ffd84a",
  });

  const state = {
    app: null,
    config: null,
    readerSession: null,
    pdfDocument: null,
    pageCount: 0,
    currentPage: 1,
    pagePolicies: new Map(),
    thumbCache: new Map(),
    thumbnailCards: new Map(),
    thumbnailObserver: null,
    tocGroups: [],
    tocMenuButtons: [],
    outlineLinks: [],
    syncQueued: false,
  };

  const elements = {
    accessSummary: document.querySelector("#access-summary"),
    accessSummaryText: document.querySelector("#access-summary-text"),
    bookMount: document.querySelector("#book-mount"),
    bookTitle: document.querySelector("#book-title"),
    currentPageChip: document.querySelector("#current-page-chip"),
    errorMessage: document.querySelector("#error-message"),
    errorPanel: document.querySelector("#error-panel"),
    loadingDetail: document.querySelector("#loading-detail"),
    loadingOverlay: document.querySelector("#loading-overlay"),
    loadingTitle: document.querySelector("#loading-title"),
    nextPage: document.querySelector("#next-page"),
    outlineClose: document.querySelector("#outline-close"),
    outlineContent: document.querySelector("#outline-content"),
    outlineToggle: document.querySelector("#outline-toggle"),
    pageSelect: document.querySelector("#page-select"),
    previousPage: document.querySelector("#previous-page"),
    thumbnailStrip: document.querySelector("#thumbnail-strip"),
    tocJump: document.querySelector("#toc-jump"),
    tocMenu: document.querySelector("#toc-menu"),
    tocMenuList: document.querySelector("#toc-menu-list"),
    tocMenuSummary: document.querySelector("#toc-menu-summary"),
    tocPageCount: document.querySelector("#toc-page-count"),
    workspace: document.querySelector("#workspace"),
  };

  function clamp(value, minimum, maximum) {
    return Math.min(maximum, Math.max(minimum, value));
  }

  function asInteger(value, fallback) {
    const parsed = Number.parseInt(value, 10);
    return Number.isFinite(parsed) ? parsed : fallback;
  }

  function alphabeticIndex(index) {
    let value = Math.max(0, index) + 1;
    let label = "";
    while (value > 0) {
      value -= 1;
      label = String.fromCharCode(65 + (value % 26)) + label;
      value = Math.floor(value / 26);
    }
    return label;
  }

  function displayedPageNumber(physicalPage) {
    return state.config.pageNumberStart + physicalPage - 1;
  }

  function displayedPageLabel(physicalPage, compact = false) {
    const number = displayedPageNumber(physicalPage);
    if (number < 0) {
      const prefix = compact ? "前置" : "前置页";
      return `${prefix} ${alphabeticIndex(physicalPage - 1)}`;
    }
    return compact ? `${number}` : `第 ${number} 页`;
  }

  function currentPageCounter(physicalPage) {
    const number = displayedPageNumber(physicalPage);
    const finalNumber = displayedPageNumber(state.pageCount);
    if (number < 0 || finalNumber < 0) return displayedPageLabel(physicalPage);
    return `第 ${number} / ${finalNumber} 页`;
  }

  function restrictedPageCode(physicalPage) {
    const number = displayedPageNumber(physicalPage);
    if (number < 0) return `FRONT ${alphabeticIndex(physicalPage - 1)}`;
    return `PAGE ${String(number).padStart(3, "0")}`;
  }

  function normalizePhysicalPages(rawEntries) {
    const pages = new Set();

    const addPage = (value) => {
      const page = asInteger(value, 0);
      if (page > 0) pages.add(page);
    };

    const visit = (entry) => {
      if (Array.isArray(entry)) {
        entry.forEach(visit);
        return;
      }
      if (typeof entry === "number" || typeof entry === "string") {
        addPage(entry);
        return;
      }
      if (!entry || typeof entry !== "object") return;
      if (Array.isArray(entry.pages)) {
        entry.pages.forEach(visit);
        return;
      }
      if (entry.page != null) {
        addPage(entry.page);
        return;
      }
      const from = asInteger(entry.from, 0);
      const to = asInteger(entry.to, from);
      if (from > 0 && to >= from && to - from <= 10000) {
        for (let page = from; page <= to; page += 1) pages.add(page);
      }
    };

    visit(rawEntries);

    return Array.from(pages).sort((left, right) => left - right);
  }

  function groupConsecutivePages(pages) {
    const groups = [];
    pages.forEach((page) => {
      const current = groups.at(-1);
      if (current && page === current.end + 1) {
        current.end = page;
        current.pages.push(page);
      } else {
        groups.push({ start: page, end: page, pages: [page] });
      }
    });
    return groups;
  }

  function normalizeTocGroups(rawConfig) {
    if (Array.isArray(rawConfig.tableOfContentsGroups)) {
      return rawConfig.tableOfContentsGroups.flatMap((entry, index) => {
        if (!entry || typeof entry !== "object" || Array.isArray(entry)) return [];
        const pages = normalizePhysicalPages(entry);
        if (!pages.length) return [];
        const configuredName = String(entry.name || "").trim();
        return [{
          name: configuredName || `目录 ${index + 1}`,
          start: pages[0],
          end: pages.at(-1),
          pages,
        }];
      });
    }

    return groupConsecutivePages(
      normalizePhysicalPages(rawConfig.tableOfContentsPages || []),
    ).map((group, index) => ({
      ...group,
      name: `目录 ${index + 1}`,
    }));
  }

  function pageRunLabel(run, displayed) {
    if (displayed) {
      if (run.start === run.end) return displayedPageLabel(run.start);
      const startNumber = displayedPageNumber(run.start);
      const endNumber = displayedPageNumber(run.end);
      if (startNumber >= 0 && endNumber >= 0) {
        return `第 ${startNumber}–${endNumber} 页`;
      }
      return `${displayedPageLabel(run.start)} — ${displayedPageLabel(run.end)}`;
    }
    return run.start === run.end ? `${run.start}` : `${run.start}–${run.end}`;
  }

  function tocGroupRangeLabel(group) {
    return groupConsecutivePages(group.pages)
      .map((run) => pageRunLabel(run, true))
      .join("、");
  }

  function tocGroupPhysicalLabel(group) {
    return groupConsecutivePages(group.pages)
      .map((run) => pageRunLabel(run, false))
      .join("、");
  }

  function setTocMenuOpen(open) {
    const shouldOpen = Boolean(open && state.tocGroups.length > 1);
    elements.tocMenu.hidden = !shouldOpen;
    elements.tocJump.setAttribute("aria-expanded", String(shouldOpen));
    if (shouldOpen) {
      requestAnimationFrame(() => state.tocMenuButtons[0]?.button.focus());
    }
  }

  function renderTocMenu() {
    state.tocMenuButtons = [];
    const fragment = document.createDocumentFragment();

    state.tocGroups.forEach((group, index) => {
      const button = document.createElement("button");
      button.type = "button";
      button.className = "toc-menu-item";
      button.setAttribute("role", "menuitem");
      button.title = `${group.name}：跳转到${tocGroupRangeLabel(group)}（PDF 物理页 ${tocGroupPhysicalLabel(group)}）`;

      const marker = document.createElement("span");
      marker.className = "toc-menu-index";
      marker.textContent = String(index + 1).padStart(2, "0");

      const copy = document.createElement("span");
      copy.className = "toc-menu-copy";
      const name = document.createElement("strong");
      name.textContent = group.name;
      const range = document.createElement("span");
      range.textContent = tocGroupRangeLabel(group);
      copy.append(name, range);

      const count = document.createElement("span");
      count.className = "toc-menu-page-count";
      count.textContent = `${group.pages.length} 页`;

      button.append(marker, copy, count);
      button.addEventListener("click", () => {
        setTocMenuOpen(false);
        goToPage(group.start);
      });
      state.tocMenuButtons.push({ button, group });
      fragment.append(button);
    });

    elements.tocMenuList.replaceChildren(fragment);
    elements.tocMenuSummary.textContent = `${state.tocGroups.length} 组 · ${state.config.tableOfContentsPages.length} 页`;
  }

  function normalizeConfig(rawConfig) {
    if (!rawConfig || typeof rawConfig !== "object") {
      throw new Error("reader-config.json 必须包含一个 JSON 对象。 ");
    }

    const documentUrl = String(rawConfig.document || "").trim();
    if (!documentUrl) {
      throw new Error("reader-config.json 缺少 document 字段。 ");
    }

    const defaults = {
      ...DEFAULT_RESTRICTION,
      ...(rawConfig.restrictionDefaults || {}),
    };
    const pagePolicies = new Map();
    const entries = Array.isArray(rawConfig.restrictedPages)
      ? rawConfig.restrictedPages
      : [];

    const registerPage = (pageNumber, override) => {
      const page = asInteger(pageNumber, 0);
      if (page < 1) return;
      pagePolicies.set(page, {
        ...defaults,
        ...(override && typeof override === "object" ? override : {}),
        page,
      });
    };

    entries.forEach((entry) => {
      if (typeof entry === "number" || typeof entry === "string") {
        registerPage(entry);
        return;
      }
      if (!entry || typeof entry !== "object") return;

      if (Array.isArray(entry.pages)) {
        entry.pages.forEach((page) => registerPage(page, entry));
        return;
      }

      if (entry.page != null) {
        registerPage(entry.page, entry);
        return;
      }

      const from = asInteger(entry.from, 0);
      const to = asInteger(entry.to, from);
      if (from > 0 && to >= from) {
        for (let page = from; page <= to; page += 1) {
          registerPage(page, entry);
        }
      }
    });

    const tableOfContentsGroups = normalizeTocGroups(rawConfig);
    const tableOfContentsPages = Array.from(
      new Set(tableOfContentsGroups.flatMap((group) => group.pages)),
    ).sort((left, right) => left - right);

    return {
      document: documentUrl,
      title: String(rawConfig.title || "PDF 档案").trim(),
      railTitle: String(rawConfig.railTitle || rawConfig.title || "三角机构·职能手册").trim(),
      initialPage: Math.max(1, asInteger(rawConfig.initialPage, 1)),
      pageNumberStart: asInteger(rawConfig.pageNumberStart, 1),
      tableOfContentsGroups,
      tableOfContentsPages,
      outlineInitiallyOpen: rawConfig.outlineInitiallyOpen !== false,
      enable3D: rawConfig.enable3D !== false,
      pagePolicies,
    };
  }

  function installPdfAccessGuard(pagePolicies) {
    const originalPdfJs = window.pdfjsLib;
    if (!originalPdfJs || typeof originalPdfJs.getDocument !== "function") {
      throw new Error("PDF.js 没有正确载入。 ");
    }

    const originalGetDocument = originalPdfJs.getDocument.bind(originalPdfJs);
    const guardedDocuments = new WeakMap();

    const guardPage = (page, policy) =>
      new Proxy(page, {
        get(target, property) {
          if (property === "render") {
            return (renderParameters) =>
              createRestrictedRenderTask(renderParameters, policy);
          }
          if (property === "getAnnotations") {
            return async () => [];
          }
          if (property === "getTextContent") {
            return async () => ({ items: [], styles: {}, lang: null });
          }
          if (property === "streamTextContent") {
            return () =>
              new ReadableStream({
                start(controller) {
                  controller.close();
                },
              });
          }

          const value = Reflect.get(target, property, target);
          return typeof value === "function" ? value.bind(target) : value;
        },
        set(target, property, value) {
          return Reflect.set(target, property, value, target);
        },
      });

    const guardDocument = (documentProxy) => {
      if (guardedDocuments.has(documentProxy)) {
        return guardedDocuments.get(documentProxy);
      }

      const guardedPages = new Map();
      const guardedDocument = new Proxy(documentProxy, {
        get(target, property) {
          if (property === "getPage") {
            return async (pageNumber) => {
              const page = await target.getPage(pageNumber);
              const policy = pagePolicies.get(Number(pageNumber));
              if (!policy) return page;
              if (!guardedPages.has(pageNumber)) {
                guardedPages.set(pageNumber, guardPage(page, policy));
              }
              return guardedPages.get(pageNumber);
            };
          }

          const value = Reflect.get(target, property, target);
          return typeof value === "function" ? value.bind(target) : value;
        },
      });

      guardedDocuments.set(documentProxy, guardedDocument);
      return guardedDocument;
    };

    window.pdfjsLib = new Proxy(originalPdfJs, {
      get(target, property) {
        if (property === "getDocument") {
          return (...parameters) => {
            const loadingTask = originalGetDocument(...parameters);
            const guardedPromise = loadingTask.promise.then(guardDocument);

            return new Proxy(loadingTask, {
              get(task, taskProperty) {
                if (taskProperty === "promise") return guardedPromise;
                const value = Reflect.get(task, taskProperty, task);
                return typeof value === "function" ? value.bind(task) : value;
              },
              set(task, taskProperty, value) {
                return Reflect.set(task, taskProperty, value, task);
              },
            });
          };
        }

        return Reflect.get(target, property, target);
      },
    });
  }

  function createRestrictedRenderTask(renderParameters, policy) {
    let cancelled = false;
    let rejectPromise;

    const promise = new Promise((resolve, reject) => {
      rejectPromise = reject;
      requestAnimationFrame(() => {
        if (cancelled) {
          resolve();
          return;
        }
        try {
          drawRestrictedPage(renderParameters.canvasContext, policy);
          resolve();
        } catch (error) {
          reject(error);
        }
      });
    });

    return {
      promise,
      cancel() {
        cancelled = true;
        rejectPromise = null;
      },
      get separateAnnots() {
        return false;
      },
    };
  }

  function fitText(context, text, maxWidth, startingSize, minimumSize) {
    let size = startingSize;
    while (size > minimumSize) {
      context.font = `900 ${size}px "Arial Black", "Microsoft YaHei", sans-serif`;
      if (context.measureText(text).width <= maxWidth) break;
      size -= 2;
    }
    return size;
  }

  function wrapCanvasText(context, text, maxWidth) {
    const content = String(text || "").trim();
    if (!content) return [];
    const tokens = /[\u3400-\u9fff]/.test(content)
      ? Array.from(content)
      : content.split(/\s+/);
    const joiner = /[\u3400-\u9fff]/.test(content) ? "" : " ";
    const lines = [];
    let current = "";

    tokens.forEach((token) => {
      const candidate = current ? `${current}${joiner}${token}` : token;
      if (context.measureText(candidate).width > maxWidth && current) {
        lines.push(current);
        current = token;
      } else {
        current = candidate;
      }
    });
    if (current) lines.push(current);
    return lines;
  }

  function drawRestrictedPage(context, policy) {
    const canvas = context.canvas;
    const width = canvas.width;
    const height = canvas.height;
    const shortSide = Math.min(width, height);
    const accent = policy.accent || DEFAULT_RESTRICTION.accent;
    const warning = policy.warning || DEFAULT_RESTRICTION.warning;
    const pageLabel = restrictedPageCode(policy.page);

    context.save();
    context.setTransform(1, 0, 0, 1, 0, 0);
    context.clearRect(0, 0, width, height);
    context.fillStyle = "#080a0f";
    context.fillRect(0, 0, width, height);

    const gradient = context.createRadialGradient(
      width * 0.5,
      height * 0.42,
      0,
      width * 0.5,
      height * 0.42,
      Math.max(width, height) * 0.72,
    );
    gradient.addColorStop(0, "rgba(255,59,79,0.14)");
    gradient.addColorStop(0.46, "rgba(23,27,37,0.7)");
    gradient.addColorStop(1, "#07090d");
    context.fillStyle = gradient;
    context.fillRect(0, 0, width, height);

    context.globalAlpha = 0.2;
    context.strokeStyle = "#667080";
    context.lineWidth = Math.max(1, shortSide * 0.0015);
    const grid = Math.max(16, shortSide * 0.055);
    for (let x = 0; x <= width; x += grid) {
      context.beginPath();
      context.moveTo(x, 0);
      context.lineTo(x, height);
      context.stroke();
    }
    for (let y = 0; y <= height; y += grid) {
      context.beginPath();
      context.moveTo(0, y);
      context.lineTo(width, y);
      context.stroke();
    }
    context.globalAlpha = 1;

    const edge = Math.max(8, shortSide * 0.032);
    context.strokeStyle = accent;
    context.lineWidth = Math.max(3, shortSide * 0.007);
    context.strokeRect(edge, edge, width - edge * 2, height - edge * 2);
    context.strokeStyle = "rgba(255,255,255,0.16)";
    context.lineWidth = Math.max(1, shortSide * 0.002);
    context.strokeRect(edge * 1.7, edge * 1.7, width - edge * 3.4, height - edge * 3.4);

    const stripeHeight = Math.max(12, height * 0.032);
    const drawHazardStripe = (y) => {
      context.save();
      context.beginPath();
      context.rect(edge, y, width - edge * 2, stripeHeight);
      context.clip();
      context.fillStyle = warning;
      context.fillRect(edge, y, width - edge * 2, stripeHeight);
      context.fillStyle = "#101217";
      const stripe = stripeHeight * 1.7;
      for (let x = -stripe; x < width + stripe; x += stripe) {
        context.beginPath();
        context.moveTo(x, y + stripeHeight);
        context.lineTo(x + stripeHeight * 0.68, y);
        context.lineTo(x + stripeHeight * 1.2, y);
        context.lineTo(x + stripeHeight * 0.52, y + stripeHeight);
        context.closePath();
        context.fill();
      }
      context.restore();
    };
    drawHazardStripe(edge);
    drawHazardStripe(height - edge - stripeHeight);

    context.fillStyle = "rgba(255,255,255,0.72)";
    context.font = `800 ${Math.max(8, shortSide * 0.024)}px ui-monospace, Consolas, monospace`;
    context.textAlign = "left";
    context.textBaseline = "middle";
    context.fillText(
      "TRIANGLE AGENCY / CONTROLLED MATERIAL",
      edge * 2.2,
      edge + stripeHeight + shortSide * 0.045,
    );
    context.textAlign = "right";
    context.fillStyle = warning;
    context.fillText(
      pageLabel,
      width - edge * 2.2,
      edge + stripeHeight + shortSide * 0.045,
    );

    const emblemY = height * 0.34;
    const emblemSize = shortSide * 0.18;
    context.save();
    context.translate(width * 0.5, emblemY);
    context.rotate(Math.PI / 4);
    context.fillStyle = "rgba(255,59,79,0.1)";
    context.strokeStyle = accent;
    context.lineWidth = Math.max(3, shortSide * 0.007);
    context.fillRect(-emblemSize / 2, -emblemSize / 2, emblemSize, emblemSize);
    context.strokeRect(-emblemSize / 2, -emblemSize / 2, emblemSize, emblemSize);
    context.rotate(-Math.PI / 4);

    const lockWidth = emblemSize * 0.35;
    const lockHeight = emblemSize * 0.28;
    context.strokeStyle = "#f8f4ea";
    context.lineWidth = Math.max(2, shortSide * 0.008);
    context.beginPath();
    context.arc(0, -lockHeight * 0.5, lockWidth * 0.42, Math.PI, 0);
    context.stroke();
    context.fillStyle = "#f8f4ea";
    context.fillRect(-lockWidth / 2, -lockHeight * 0.4, lockWidth, lockHeight);
    context.fillStyle = "#080a0f";
    context.beginPath();
    context.arc(0, -lockHeight * 0.02, lockWidth * 0.07, 0, Math.PI * 2);
    context.fill();
    context.fillRect(-lockWidth * 0.035, 0, lockWidth * 0.07, lockHeight * 0.2);
    context.restore();

    context.textAlign = "center";
    context.textBaseline = "alphabetic";
    const title = String(policy.title || DEFAULT_RESTRICTION.title).toUpperCase();
    const titleSize = fitText(
      context,
      title,
      width * 0.78,
      Math.max(18, shortSide * 0.105),
      Math.max(12, shortSide * 0.04),
    );
    context.font = `900 ${titleSize}px "Arial Black", "Microsoft YaHei", sans-serif`;
    context.fillStyle = "#f8f4ea";
    context.fillText(title, width * 0.5, height * 0.55);

    context.fillStyle = accent;
    context.fillRect(width * 0.29, height * 0.575, width * 0.42, Math.max(3, shortSide * 0.009));

    const codeSize = Math.max(8, shortSide * 0.028);
    context.font = `900 ${codeSize}px ui-monospace, Consolas, monospace`;
    context.fillStyle = warning;
    context.fillText(
      String(policy.code || DEFAULT_RESTRICTION.code),
      width * 0.5,
      height * 0.64,
    );

    if (shortSide >= 220) {
      const bodySize = Math.max(10, shortSide * 0.031);
      context.font = `600 ${bodySize}px "Microsoft YaHei", system-ui, sans-serif`;
      context.fillStyle = "rgba(244,242,235,0.78)";
      const lines = wrapCanvasText(context, policy.message, width * 0.68).slice(0, 3);
      const lineHeight = bodySize * 1.55;
      lines.forEach((line, index) => {
        context.fillText(line, width * 0.5, height * 0.7 + index * lineHeight);
      });
    }

    context.font = `700 ${Math.max(7, shortSide * 0.02)}px ui-monospace, Consolas, monospace`;
    context.fillStyle = "rgba(255,255,255,0.38)";
    context.fillText(
      "AUTHORIZATION STATUS: DENIED  /  EVENT LOGGED",
      width * 0.5,
      height - edge - stripeHeight - shortSide * 0.045,
    );
    context.restore();
  }

  function showError(error) {
    const message = error instanceof Error ? error.message : String(error);
    console.error(error);
    elements.loadingOverlay.classList.add("is-hidden");
    elements.errorMessage.textContent = `${message} 请确认已通过本项目的本地服务器访问，而不是直接双击 index.html。`;
    elements.errorPanel.hidden = false;
  }

  function setOutlineOpen(open) {
    elements.workspace.classList.toggle("outline-collapsed", !open);
    elements.outlineToggle.setAttribute("aria-expanded", String(open));
  }

  function bindStaticControls() {
    elements.outlineToggle.addEventListener("click", () => {
      setOutlineOpen(elements.workspace.classList.contains("outline-collapsed"));
    });
    elements.outlineClose.addEventListener("click", () => setOutlineOpen(false));
    elements.tocJump.addEventListener("click", (event) => {
      event.stopPropagation();
      if (state.tocGroups.length === 1) {
        goToPage(state.tocGroups[0].start);
      } else if (state.tocGroups.length > 1) {
        setTocMenuOpen(elements.tocMenu.hidden);
      }
    });
    document.addEventListener("click", (event) => {
      if (
        !elements.tocMenu.hidden &&
        !elements.tocMenu.contains(event.target) &&
        !elements.tocJump.contains(event.target)
      ) {
        setTocMenuOpen(false);
      }
    });
    elements.previousPage.addEventListener("click", () => goToPage(state.currentPage - 1));
    elements.nextPage.addEventListener("click", () => goToPage(state.currentPage + 1));
    elements.pageSelect.addEventListener("change", (event) => {
      goToPage(asInteger(event.target.value, state.currentPage));
    });

    document.addEventListener("keydown", (event) => {
      if (event.key === "Escape" && !elements.tocMenu.hidden) {
        event.preventDefault();
        setTocMenuOpen(false);
        elements.tocJump.focus();
        return;
      }
      if (!state.app || event.altKey || event.ctrlKey || event.metaKey) return;
      const tagName = event.target && event.target.tagName;
      if (["INPUT", "SELECT", "TEXTAREA", "BUTTON"].includes(tagName)) return;
      if (event.key === "ArrowLeft" || event.key === "PageUp") {
        event.preventDefault();
        state.app.prev();
      } else if (event.key === "ArrowRight" || event.key === "PageDown") {
        event.preventDefault();
        state.app.next();
      } else if (event.key === "Home") {
        event.preventDefault();
        goToPage(1);
      } else if (event.key === "End") {
        event.preventDefault();
        goToPage(state.pageCount);
      }
    });
  }

  function goToPage(pageNumber) {
    if (!state.app || !state.pageCount) return;
    const page = clamp(asInteger(pageNumber, 1), 1, state.pageCount);
    state.app.gotoPage(page);
    window.setTimeout(() => syncCurrentPage(page), 30);
  }

  function populatePageSelector() {
    const fragment = document.createDocumentFragment();
    for (let page = 1; page <= state.pageCount; page += 1) {
      const option = document.createElement("option");
      option.value = String(page);
      option.textContent = state.pagePolicies.has(page)
        ? `${displayedPageLabel(page)} · 受限`
        : displayedPageLabel(page);
      fragment.append(option);
    }
    elements.pageSelect.replaceChildren(fragment);
    elements.pageSelect.disabled = false;
    elements.previousPage.disabled = false;
    elements.nextPage.disabled = false;
  }

  function scheduleCurrentPageSync(app) {
    if (state.syncQueued) return;
    state.syncQueued = true;
    requestAnimationFrame(() => {
      state.syncQueued = false;
      const page = app && app.target ? app.target._activePage : state.currentPage;
      syncCurrentPage(page);
    });
  }

  function syncCurrentPage(pageNumber) {
    if (!state.pageCount) return;
    const page = clamp(asInteger(pageNumber, 1), 1, state.pageCount);
    const changed = page !== state.currentPage;
    state.currentPage = page;
    const restricted = state.pagePolicies.has(page);

    elements.pageSelect.value = String(page);
    elements.currentPageChip.textContent = currentPageCounter(page);
    elements.previousPage.disabled = page <= 1;
    elements.nextPage.disabled = page >= state.pageCount;
    elements.accessSummary.classList.toggle("restricted", restricted);
    elements.accessSummaryText.textContent = restricted
      ? `${displayedPageLabel(page)}访问受限`
      : `${state.pagePolicies.size} 页受限 · 当前页可访问`;
    elements.tocJump.classList.toggle(
      "is-current",
      state.config.tableOfContentsPages.includes(page),
    );
    state.tocMenuButtons.forEach(({ button, group }) => {
      button.classList.toggle("is-current", group.pages.includes(page));
    });

    state.outlineLinks.forEach(({ element, page: linkPage }) => {
      element.classList.toggle("active", linkPage === page);
    });

    if (!state.thumbnailCards.size) buildThumbnailStrip();
    syncThumbnailSelection(page, changed);
  }

  async function renderThumbnailData(pageNumber) {
    if (state.thumbCache.has(pageNumber)) {
      return state.thumbCache.get(pageNumber);
    }

    const renderPromise = (async () => {
      const page = await state.pdfDocument.getPage(pageNumber);
      const viewport = page.getViewport({ scale: 1 });
      const targetWidth = 180;
      const scale = targetWidth / viewport.width;
      const scaledViewport = page.getViewport({ scale });
      const canvas = document.createElement("canvas");
      canvas.width = Math.max(1, Math.round(scaledViewport.width));
      canvas.height = Math.max(1, Math.round(scaledViewport.height));
      const context = canvas.getContext("2d", { alpha: false });
      await page.render({ canvasContext: context, viewport: scaledViewport }).promise;
      return canvas.toDataURL("image/jpeg", 0.8);
    })().catch((error) => {
      state.thumbCache.delete(pageNumber);
      throw error;
    });

    state.thumbCache.set(pageNumber, renderPromise);
    if (state.thumbCache.size > 72) {
      const oldestPage = state.thumbCache.keys().next().value;
      if (oldestPage !== state.currentPage) state.thumbCache.delete(oldestPage);
    }
    return renderPromise;
  }

  function hydrateThumbnailCard(card) {
    if (!card || card.dataset.thumbnailState) return;
    card.dataset.thumbnailState = "loading";
    const page = Number(card.dataset.page);
    const media = card.querySelector(".thumbnail-media");

    const spinner = document.createElement("span");
    spinner.className = "mini-spinner";
    spinner.setAttribute("aria-hidden", "true");
    media.replaceChildren(spinner);

    renderThumbnailData(page)
      .then((dataUrl) => {
        if (!card.isConnected) return;
        const image = new Image();
        image.alt = "";
        image.decoding = "async";
        image.src = dataUrl;
        media.replaceChildren(image);
        card.dataset.thumbnailState = "ready";
        state.thumbnailObserver?.unobserve(card);
      })
      .catch((error) => {
        console.warn(`第 ${page} 页缩略图生成失败`, error);
        card.dataset.thumbnailState = "error";
        if (card.isConnected) media.textContent = "—";
      });
  }

  function buildThumbnailStrip() {
    if (!state.pdfDocument || !state.pageCount) return;
    state.thumbnailObserver?.disconnect();
    state.thumbnailCards.clear();
    const fragment = document.createDocumentFragment();

    for (let page = 1; page <= state.pageCount; page += 1) {
      const card = document.createElement("button");
      card.type = "button";
      card.className = "thumbnail-card";
      card.dataset.page = String(page);
      card.setAttribute("role", "listitem");
      card.setAttribute("aria-label", `跳转到${displayedPageLabel(page)}`);
      if (state.pagePolicies.has(page)) card.classList.add("restricted");

      const media = document.createElement("span");
      media.className = "thumbnail-media thumbnail-media-pending";
      media.setAttribute("aria-hidden", "true");

      const label = document.createElement("span");
      label.className = "thumbnail-label";
      label.textContent = displayedPageLabel(page, true);
      card.append(media, label);
      card.addEventListener("click", () => goToPage(page));
      state.thumbnailCards.set(page, card);
      fragment.append(card);
    }

    elements.thumbnailStrip.replaceChildren(fragment);
    elements.thumbnailStrip.setAttribute("aria-busy", "false");

    if ("IntersectionObserver" in window) {
      state.thumbnailObserver = new IntersectionObserver(
        (entries) => {
          entries.forEach((entry) => {
            if (entry.isIntersecting) hydrateThumbnailCard(entry.target);
          });
        },
        {
          root: elements.thumbnailStrip,
          rootMargin: "240px",
          threshold: 0.01,
        },
      );
      state.thumbnailCards.forEach((card) => state.thumbnailObserver.observe(card));
    } else {
      state.thumbnailCards.forEach(hydrateThumbnailCard);
    }
  }

  function syncThumbnailSelection(activePage, shouldScroll) {
    elements.thumbnailStrip
      .querySelector(".thumbnail-card.active")
      ?.classList.remove("active");
    const activeCard = state.thumbnailCards.get(activePage);
    if (!activeCard) return;
    activeCard.classList.add("active");
    hydrateThumbnailCard(activeCard);

    if (!shouldScroll && activeCard.dataset.hasAutoPositioned) return;
    activeCard.dataset.hasAutoPositioned = "true";
    requestAnimationFrame(() => {
      const isVertical =
        getComputedStyle(elements.thumbnailStrip).flexDirection === "column";
      const currentOffset = isVertical
        ? elements.thumbnailStrip.scrollTop
        : elements.thumbnailStrip.scrollLeft;
      const targetOffset = isVertical ? activeCard.offsetTop : activeCard.offsetLeft;
      const viewportSize = isVertical
        ? elements.thumbnailStrip.clientHeight
        : elements.thumbnailStrip.clientWidth;
      const isLongJump = Math.abs(targetOffset - currentOffset) > viewportSize * 2;
      activeCard.scrollIntoView({
        behavior: shouldScroll && !isLongJump ? "smooth" : "auto",
        block: isVertical ? "center" : "nearest",
        inline: isVertical ? "nearest" : "center",
      });
    });
  }

  async function resolveOutlineDestination(item) {
    if (item.url) return { url: item.url, page: null };
    if (!item.dest) return { url: null, page: null };

    try {
      const destination =
        typeof item.dest === "string"
          ? await state.pdfDocument.getDestination(item.dest)
          : item.dest;
      if (!destination || !destination[0]) return { url: null, page: null };
      const pageIndex = await state.pdfDocument.getPageIndex(destination[0]);
      return { url: null, page: pageIndex + 1 };
    } catch (error) {
      console.warn("无法解析 PDF 目录目标", item.title, error);
      return { url: null, page: null };
    }
  }

  async function decorateOutlineItems(items) {
    return Promise.all(
      items.map(async (item) => ({
        title: String(item.title || "未命名条目").replace(/\u0000/g, ""),
        ...(await resolveOutlineDestination(item)),
        items: await decorateOutlineItems(item.items || []),
      })),
    );
  }

  function createOutlineLink(item) {
    const link = item.url
      ? document.createElement("a")
      : document.createElement("button");
    link.className = "outline-link";

    const title = document.createElement("span");
    title.textContent = item.title;
    link.append(title);

    if (item.url) {
      link.href = item.url;
      link.target = "_blank";
      link.rel = "noopener noreferrer";
      const marker = document.createElement("span");
      marker.className = "outline-page-number";
      marker.textContent = "↗";
      link.append(marker);
    } else {
      link.type = "button";
      if (item.page) {
        const number = document.createElement("span");
        number.className = "outline-page-number";
        number.textContent = displayedPageLabel(item.page, true);
        link.append(number);
        link.addEventListener("click", () => goToPage(item.page));
        if (state.pagePolicies.has(item.page)) link.classList.add("restricted");
        state.outlineLinks.push({ element: link, page: item.page });
      } else {
        link.disabled = true;
      }
    }
    return link;
  }

  function renderOutlineList(items, depth) {
    const list = document.createElement("ul");
    items.forEach((item) => {
      const listItem = document.createElement("li");
      const link = createOutlineLink(item);
      if (item.items.length) {
        const details = document.createElement("details");
        details.className = "outline-group";
        details.open = depth < 1;
        const summary = document.createElement("summary");
        summary.append(link);
        details.append(summary, renderOutlineList(item.items, depth + 1));
        listItem.append(details);
      } else {
        listItem.append(link);
      }
      list.append(listItem);
    });
    return list;
  }

  function fallbackPageOutline() {
    return Array.from({ length: state.pageCount }, (_, index) => ({
      title: index === 0 ? "封面" : displayedPageLabel(index + 1),
      page: index + 1,
      url: null,
      items: [],
    }));
  }

  async function buildOutline() {
    state.outlineLinks = [];
    try {
      const rawOutline = (await state.pdfDocument.getOutline()) || [];
      const outline = rawOutline.length
        ? await decorateOutlineItems(rawOutline)
        : fallbackPageOutline();
      const list = renderOutlineList(outline, 0);
      list.classList.add("outline-list");

      if (!rawOutline.length) {
        const notice = document.createElement("p");
        notice.className = "outline-loading";
        notice.textContent = "此 PDF 未提供书签，以下按页码列出。";
        notice.style.minHeight = "auto";
        elements.outlineContent.replaceChildren(notice, list);
      } else {
        elements.outlineContent.replaceChildren(list);
      }
    } catch (error) {
      console.warn("PDF 目录读取失败，将使用页码目录。", error);
      const list = renderOutlineList(fallbackPageOutline(), 0);
      list.classList.add("outline-list");
      elements.outlineContent.replaceChildren(list);
    }
  }

  function enhanceDearFlipToolbar() {
    const controls = elements.bookMount.querySelector(".df-ui-controls");
    const more = controls?.querySelector(".df-ui-more");
    if (!controls || !more || more.dataset.agencyToolbarReady === "true") return;

    controls.setAttribute("role", "toolbar");
    controls.setAttribute("aria-label", "手册显示工具");
    const labels = new Map([
      [".df-ui-zoomin", "放大"],
      [".df-ui-zoomout", "缩小"],
      [".df-ui-fullscreen", "切换全屏"],
      [".df-ui-more", "更多工具"],
      [".df-ui-pagemode", "切换单页或双页"],
      [".df-ui-start", "跳到第一页"],
      [".df-ui-end", "跳到最后一页"],
      [".df-ui-sound", "开启或关闭翻页声音"],
    ]);
    labels.forEach((label, selector) => {
      controls.querySelectorAll(selector).forEach((button) => {
        button.setAttribute("role", "button");
        button.setAttribute("aria-label", label);
        button.setAttribute("title", label);
        if (!button.hasAttribute("tabindex")) button.tabIndex = 0;
      });
    });

    const setMoreOpen = (open) => {
      more.classList.toggle("df-active", open);
      more.setAttribute("aria-expanded", String(open));
    };
    more.dataset.agencyToolbarReady = "true";
    more.setAttribute("aria-haspopup", "menu");
    more.setAttribute("aria-expanded", "false");
    more.querySelector(".more-container")?.setAttribute("role", "menu");

    more.addEventListener("click", (event) => {
      if (event.target.closest(".more-container")) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      setMoreOpen(!more.classList.contains("df-active"));
    }, true);
    more.addEventListener("keydown", (event) => {
      if (event.target !== more) return;
      if (event.key === "Enter" || event.key === " ") {
        event.preventDefault();
        event.stopImmediatePropagation();
        setMoreOpen(!more.classList.contains("df-active"));
      } else if (event.key === "Escape") {
        setMoreOpen(false);
        more.focus();
      }
    }, true);
    document.addEventListener("pointerdown", (event) => {
      if (!more.contains(event.target)) setMoreOpen(false);
    }, true);
  }

  async function onReaderReady(app) {
    state.app = app;
    state.pdfDocument = app.contentProvider.pdfDocument;
    state.pageCount = state.pdfDocument.numPages;

    for (const page of Array.from(state.pagePolicies.keys())) {
      if (page > state.pageCount) state.pagePolicies.delete(page);
    }
    state.config.tableOfContentsGroups = state.config.tableOfContentsGroups
      .map((group) => {
        const pages = group.pages.filter((page) => page <= state.pageCount);
        return {
          ...group,
          start: pages[0],
          end: pages.at(-1),
          pages,
        };
      })
      .filter((group) => group.pages.length > 0);
    state.config.tableOfContentsPages = Array.from(
      new Set(state.config.tableOfContentsGroups.flatMap((group) => group.pages)),
    ).sort((left, right) => left - right);

    const tocPages = state.config.tableOfContentsPages;
    state.tocGroups = state.config.tableOfContentsGroups;
    renderTocMenu();
    elements.tocJump.disabled = tocPages.length === 0;
    elements.tocPageCount.hidden = tocPages.length === 0;
    elements.tocPageCount.textContent = String(tocPages.length);
    if (tocPages.length) {
      const targetLabel = displayedPageLabel(tocPages[0]);
      const description =
        state.tocGroups.length > 1
          ? `选择目录（共 ${state.tocGroups.length} 组、${tocPages.length} 页）`
          : `跳转到目录页（${targetLabel}${tocPages.length > 1 ? `起，共 ${tocPages.length} 页` : ""}）`;
      elements.tocJump.title = description;
      elements.tocJump.setAttribute("aria-label", description);
    } else {
      elements.tocJump.title = "尚未在 reader-config.json 中配置目录页";
    }
    setTocMenuOpen(false);

    populatePageSelector();
    buildThumbnailStrip();
    await buildOutline();
    const initialPage = clamp(state.config.initialPage, 1, state.pageCount);
    syncCurrentPage(initialPage);
    if (initialPage !== 1) app.gotoPage(initialPage);

    enhanceDearFlipToolbar();
    elements.loadingOverlay.classList.add("is-hidden");
    elements.accessSummaryText.textContent = `${state.pagePolicies.size} 页受限 · 当前页可访问`;
  }

  function createDearFlipReader(config) {
    const options = {
      source: config.document,
      webgl: config.enable3D,
      height: "100%",
      backgroundColor: "transparent",
      duration: 780,
      hard: "cover",
      openPage: 1,
      pageMode: DFLIP.PAGE_MODE.DOUBLE,
      singlePageMode: DFLIP.SINGLE_PAGE_MODE.BOOKLET,
      controlsPosition: DFLIP.CONTROLSPOSITION.HIDDEN,
      enableAnnotation: true,
      linkTarget: DFLIP.LINK_TARGET.BLANK,
      enableDownload: false,
      search: false,
      autoEnableOutline: false,
      autoEnableThumbnail: false,
      hideControls: "outline,thumbnail,download,share,search,pageNumber",
      soundEnable: false,
      scrollWheel: true,
      paddingTop: 8,
      paddingRight: 8,
      paddingBottom: 8,
      paddingLeft: 8,
      maxTextureSize: 1800,
      pdfRenderQuality: 0.92,
      pdfjsSrc: `${DFLIP_ROOT}js/libs/pdf.min.js`,
      pdfjsWorkerSrc: `${DFLIP_ROOT}js/libs/pdf.worker.min.js`,
      threejsSrc: `${DFLIP_ROOT}js/libs/three.min.js`,
      mockupjsSrc: `${DFLIP_ROOT}js/libs/mockup.min.js`,
      soundFile: `${DFLIP_ROOT}sound/turn2.mp3`,
      imagesLocation: `${DFLIP_ROOT}images`,
      imageResourcesPath: `${DFLIP_ROOT}images/pdfjs/`,
      cMapUrl: `${DFLIP_ROOT}js/libs/cmaps/`,
      docParameters: {
        url: state.readerSession.documentUrl,
        ...(state.readerSession.token
          ? { httpHeaders: { "X-Reader-Token": state.readerSession.token } }
          : {}),
        rangeChunkSize: 1048576,
        cMapUrl: `${DFLIP_ROOT}js/libs/cmaps/`,
        cMapPacked: true,
        imageResourcesPath: `${DFLIP_ROOT}images/pdfjs/`,
        disableAutoFetch: false,
        disableStream: false,
        disableRange: false,
      },
      text: {
        toggleSound: "开启或关闭翻页声音",
        toggleThumbnails: "显示缩略图",
        toggleOutline: "显示目录",
        previousPage: "上一页",
        nextPage: "下一页",
        toggleFullscreen: "切换全屏",
        zoomIn: "放大",
        zoomOut: "缩小",
        singlePageMode: "单页模式",
        doublePageMode: "双页模式",
        gotoFirstPage: "第一页",
        gotoLastPage: "最后一页",
        play: "自动翻页",
        pause: "暂停自动翻页",
        loading: "正在载入",
      },
      onCreate() {
        elements.loadingDetail.textContent = "PDF 已连接，正在准备纸张纹理与 3D 场景…";
      },
      onReady(app) {
        onReaderReady(app).catch(showError);
      },
      onFlip(app) {
        scheduleCurrentPageSync(app);
      },
    };

    return window.jQuery(elements.bookMount).flipBook(config.document, options);
  }

  async function bootstrap() {
    bindStaticControls();
    const response = await fetch(CONFIG_URL, { cache: "no-store" });
    if (!response.ok) {
      throw new Error(`无法读取 ${CONFIG_URL}（HTTP ${response.status}）。`);
    }

    state.config = normalizeConfig(await response.json());
    state.pagePolicies = state.config.pagePolicies;

    const sessionResponse = await fetch("/api/manual/session", {
      cache: "no-store",
      headers: { Accept: "application/json" },
    });
    if (!sessionResponse.ok) {
      throw new Error(`无法建立 PDF 阅读会话（HTTP ${sessionResponse.status}）。`);
    }
    state.readerSession = await sessionResponse.json();
    if (!state.readerSession.documentUrl) {
      throw new Error("PDF 阅读会话响应无效。 ");
    }
    elements.bookTitle.textContent = state.config.railTitle;
    document.title = `${state.config.title} · 档案阅读器`;
    elements.accessSummaryText.textContent = `${state.pagePolicies.size} 页设为受限`;
    setOutlineOpen(state.config.outlineInitiallyOpen);

    installPdfAccessGuard(state.pagePolicies);
    elements.loadingTitle.textContent = `正在载入 ${state.config.title}`;
    elements.loadingDetail.textContent = "访问策略已生效，正在读取 PDF…";
    state.app = createDearFlipReader(state.config);
  }

  bootstrap().catch(showError);
})();
