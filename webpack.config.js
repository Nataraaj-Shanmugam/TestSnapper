const path = require('path');
const CopyPlugin = require('copy-webpack-plugin');
const TerserPlugin = require('terser-webpack-plugin');
const fs = require('fs');

// Read version from package.json for manifest injection
const packageJson = JSON.parse(fs.readFileSync(path.join(__dirname, 'package.json'), 'utf-8'));
const VERSION = packageJson.version;

// P0-2 guard: fail the build if a runtime-required library is missing.
// (PDF export shipped broken once because libs/jspdf.umd.min.js was absent
// and nothing in the pipeline checked for it.)
const REQUIRED_LIBS = ['docx.min.js', 'jspdf.umd.min.js'];
for (const lib of REQUIRED_LIBS) {
  if (!fs.existsSync(path.join(__dirname, 'libs', lib))) {
    throw new Error(
      `Required library libs/${lib} is missing. Run "npm run setup-libs" before building.`
    );
  }
}

module.exports = {
  mode: process.env.NODE_ENV === 'production' ? 'production' : 'development',
  devtool: process.env.NODE_ENV === 'production' ? false : 'inline-source-map',

  entry: {
    // Background service worker
    background: './src/background/background.js',
  },

  output: {
    path: path.resolve(__dirname, 'dist'),
    filename: 'src/background/[name].js',
    // T-19: was false, so files from earlier builds (removed sources, test
    // harnesses) survived in dist/ and could be zipped into a release.
    clean: true
  },

  module: {
    rules: [
      {
        test: /\.js$/,
        exclude: /node_modules/,
        use: {
          loader: 'babel-loader',
          options: {
            presets: [
              ['@babel/preset-env', {
                // T-30: match manifest.json minimum_chrome_version.
                targets: {
                  chrome: '105'
                },
                modules: false
              }]
            ]
          }
        }
      }
    ]
  },

  plugins: [
    new CopyPlugin({
      patterns: [
        // Manifest — inject version from package.json
        {
          from: 'manifest.json',
          to: 'manifest.json',
          transform(content) {
            // Replace version placeholder with actual version from package.json
            const manifest = JSON.parse(content.toString());
            manifest.version = VERSION;
            return JSON.stringify(manifest, null, 2);
          }
        },

        // Source files (non-bundled, loaded as ES modules by the browser).
        // Chrome 91+ natively supports all syntax used; minimum_chrome_version
        // in manifest.json enforces this (MED-025).
        { from: 'src/content', to: 'src/content' },
        { from: 'src/ui', to: 'src/ui' },
        { from: 'src/core', to: 'src/core' },

        // Assets
        { from: 'src/assets', to: 'src/assets', noErrorOnMissing: true },

        // Libraries.
        // P0-4: `from: 'libs'` copied the directory wholesale, so libs/README.md
        // — a build note, not code — shipped inside the uploaded CRX. It stated
        // the extension falls back to a CDN, which is exactly the behaviour MV3's
        // remote-hosted-code policy forbids; a reviewer grepping the package for
        // "CDN" found a first-party document asserting a violation. A package
        // should contain code, not build notes.
        {
          from: 'libs',
          to: 'libs',
          noErrorOnMissing: true,
          globOptions: { ignore: ['**/README.md'] }
        },
      ]
    })
  ],

  resolve: {
    extensions: ['.js']
  },

  optimization: {
    minimize: process.env.NODE_ENV === 'production',
    minimizer: [
      new TerserPlugin({
        // T-19: the vendored libraries are already minified and are pinned by
        // SHA-384 in scripts/download-libs.js. Re-minifying them meant the
        // shipped bytes were not the verified bytes (and Terser moved their
        // licence banners out into generated .LICENSE.txt files).
        exclude: /^libs\//
      })
    ]
  }
};
