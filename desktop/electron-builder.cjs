const fs = require('node:fs');
const path = require('node:path');
const lock = require('../server/package-lock.json');

// Electron Builder skips node_modules at the root of each resource directory.
// Copy each installed backend runtime package to its locked location, including nested versions.
const serverPackages = Object.entries(lock.packages)
  .filter(([name, pkg]) => name && !pkg.dev && (!pkg.optional || fs.existsSync(path.join(__dirname, '../server', name))))
  .map(([name]) => ({ from: 'server/' + name, to: 'server/' + name }));

module.exports = {
  "extends": null,
  "appId": "com.dms.app",
  "productName": "Document Management System",
  "toolsets": {
    "winCodeSign": "1.0.0"
  },
  "directories": {
    "output": "release",
    "buildResources": "public"
  },
  "win": {
    "target": [
      "dir"
    ],
    "requestedExecutionLevel": "asInvoker",
    "signAndEditExecutable": false,
    "signExts": [
      ".never-sign"
    ]
  },
  "nsis": {
    "oneClick": false,
    "allowToChangeInstallationDirectory": true,
    "createDesktopShortcut": true,
    "createStartMenuShortcut": true,
    "shortcutName": "Document Management System"
  },
  "asar": true,
  "asarUnpack": [
    "build/**/*"
  ],
  "files": [
    "build/**/*",
    "desktop/main.js",
    "package.json",
    "!node_modules/**/*"
  ],
  "extraResources": [
    {
      "from": "server",
      "to": "server",
      "filter": [
        "**/*",
        "!__tests__/**",
        "!scripts/**",
        "!tls/**",
        "!package-lock.json",
        "!.env.example"
      ]
    },
    ...serverPackages
  ]
};
