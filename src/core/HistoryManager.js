// File: src/core/HistoryManager.js

import { logger } from '../utils/Logger.js';

/**
 * @class HistoryManager
 * @description Manages all interactions with the browser's Session History API.
 * It provides a clean interface for navigating, listening to URL changes (like back/forward buttons),
 * and abstracting away the low-level details of `pushState` and the `popstate` event.
 */
export class HistoryManager {
  /**
   * @private
   * @type {Function|null}
   * @description The callback function to execute when the URL changes via a popstate event (e.g., browser back/forward buttons).
   * This function will receive the new path as its only argument.
   */
  #onURLChangeCallback = null;

  /**
   * @constructor
   * @description Initializes the HistoryManager and binds the popstate listener.
   */
  constructor() {
    // Bind the context of the popstate handler to this instance.
    // This ensures that `this` inside `handlePopState` refers to the HistoryManager instance.
    this.handlePopState = this.handlePopState.bind(this);
  }

  /**
   * @description Attaches the 'popstate' event listener to the window.
   * This is called to start listening for browser history navigation (back/forward buttons).
   */
  start() {
    const source = 'HistoryManager.start';
    logger.debug(source, 'Attaching popstate event listener to the window.');
    window.addEventListener('popstate', this.handlePopState);
  }

  /**
   * @description Detaches the 'popstate' event listener from the window.
   * This is a cleanup method to prevent memory leaks if the router is ever destroyed.
   */
  stop() {
    const source = 'HistoryManager.stop';
    logger.debug(source, 'Removing popstate event listener from the window.');
    window.removeEventListener('popstate', this.handlePopState);
  }

  /**
   * @description Registers a callback function to be invoked when a history navigation event occurs.
   * The VJSRouter will use this to know when it needs to render a new page.
   *
   * @param {Function} callback - The function to call. It will be passed a single argument: the new path string (e.g., '/about').
   */
  onURLChange(callback) {
    const source = 'HistoryManager.onURLChange';
    if (typeof callback === 'function') {
      this.#onURLChangeCallback = callback;
      logger.debug(source, 'URL change callback has been registered.');
    } else {
      logger.error(source, 'Provided callback is not a function. Cannot register.');
    }
  }

  /**
   * @description Pushes a new state to the browser's history.
   * This updates the URL in the address bar without a page reload and adds a new entry to the history stack.
   *
   * @param {string} path - The new URL path (e.g., '/products/123').
   * @param {string} [title=''] - The title for the new history entry (currently ignored by most browsers but good practice).
   */
  push(path, title = '') {
    const source = 'HistoryManager.push';

    if (typeof path !== 'string') {
      logger.error(source, 'Invalid path provided. Must be a string.', { path });
      return;
    }

    // We only push a new state if the path is different from the current one.
    // This prevents duplicate history entries if a link to the current page is clicked.
    if (path === this.getCurrentPath()) {
      logger.debug(source, 'Path is the same as the current one. Skipping pushState.', { path });
      return;
    }

    logger.info(source, `Pushing new state to history: "${path}".`);
    // The first argument to pushState is a state object, which we are not using yet, so it's an empty object.
    window.history.pushState({}, title, path);
  }

  /**
   * @description The event handler for the 'popstate' event.
   * This method is called by the browser when the user navigates using the back or forward buttons.
   *
   * @private
   * @param {PopStateEvent} event - The event object from the browser.
   */
  handlePopState(event) {
    const source = 'HistoryManager.handlePopState';
    const newPath = this.getCurrentPath();
    logger.info(source, 'Popstate event detected. URL changed to:', { newPath, event });

    if (this.#onURLChangeCallback) {
      // Execute the registered callback, passing it the new path so the router can render the correct page.
      this.#onURLChangeCallback(newPath);
    } else {
      logger.warn(source, 'Popstate event occurred, but no URL change callback is registered.');
    }
  }

  /**
   * @description Gets the current path from the window's location.
   *
   * @returns {string} The current path (e.g., '/about').
   */
  getCurrentPath() {
    // `window.location.pathname` gives us the path part of the URL, which is exactly what our router needs.
    return window.location.pathname;
  }
}
