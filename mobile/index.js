// Polyfills first (web3.js wants crypto.getRandomValues and Buffer), then the app.
import "./polyfill";
import { registerRootComponent } from "expo";
import App from "./src/App";

registerRootComponent(App);
