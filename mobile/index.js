// Polyfills first (crypto.getRandomValues, DOM events, crypto.subtle and Buffer for web3.js and Kit), then the app.
import "./polyfill";
import { registerRootComponent } from "expo";
import App from "./src/App";

registerRootComponent(App);
