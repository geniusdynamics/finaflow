// ABOUTME: Single source of truth for the application version number.
// ABOUTME: Import this file everywhere the version needs to be displayed.
import packageJson from "../../package.json";

export const APP_VERSION: string = packageJson.version;

export const APP_VERSION_DISPLAY = `V:${APP_VERSION}`;
export const APP_VERSION_FULL = `Version: ${APP_VERSION}`;
