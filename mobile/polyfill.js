// crypto.getRandomValues (web3.js makes keys with it), then one Buffer for everything.
import "react-native-get-random-values";
import { Buffer } from "buffer";

global.Buffer = Buffer;
