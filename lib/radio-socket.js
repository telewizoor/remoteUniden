"use strict";

module.exports = function radioSocket(controller, config, passwordHash, checkPassword) {
  return async function (password, action, callback) {
    if (typeof callback !== "function") return;
    if (typeof password !== "string" || !passwordHash || !checkPassword(password)) {
      callback({ error: "Incorrect password or no password configured." });
      return;
    }
    if (!controller) {
      callback({ error: "The RTL-SDR panel is not configured." });
      return;
    }
    try {
      const states = action === "status"
        ? await controller.status()
        : await controller.switchMode(action);
      callback({ states, scannerUrl: config.scannerUrl, messagesUrl: config.messagesUrl });
    } catch (error) {
      console.error("RTL-SDR:", error.message);
      callback({ error: error.message });
    }
  };
};
