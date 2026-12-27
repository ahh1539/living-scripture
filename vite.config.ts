import { defineConfig, type Plugin } from 'vite';

/**
 * Safely trims comments and redundant indentation inside GLSL template strings
 * while preserving preprocessor lines (#version, #define, #include, #if, etc.).
 */
function minifyGlslStrings(): Plugin {
  const GLSL_MARKER = /(?:gl_Position|gl_FragColor|fragColor|void\s+main\s*\(|uniform\s+(?:float|vec[234]|mat[234]|int|sampler)|#version\s+300\s+es)/;

  function compactGlsl(src: string): string {
    const leadingNl = /^\s*\n/.test(src) ? '\n' : '';
    const trailingNl = /\n\s*$/.test(src) ? '\n' : '';
    // Strip block comments first
    const noBlock = src.replace(/\/\*[\s\S]*?\*\//g, '');
    const out: string[] = [];
    for (const rawLine of noBlock.split('\n')) {
      // Strip single-line comments (safe in GLSL; no URLs inside shaders)
      const trimmed = rawLine.replace(/\/\/.*$/, '').trim();
      if (!trimmed) continue;
      // Collapse internal runs of spaces/tabs to a single space
      out.push(trimmed.replace(/[ \t]{2,}/g, ' '));
    }
    return leadingNl + out.join('\n') + trailingNl;
  }

  return {
    name: 'minify-glsl-strings',
    enforce: 'pre',
    transform(code, id) {
      if (!id.endsWith('.ts') || id.includes('node_modules')) return null;
      if (!GLSL_MARKER.test(code)) return null;

      let changed = false;
      // Only touch template literals without ${...} interpolations, or compact static chunks safely
      const next = code.replace(/`([^`$\\]*(?:\\.[^`$\\]*)*)`/g, (full, body: string) => {
        if (body.length < 160 || !GLSL_MARKER.test(body)) return full;
        const compacted = compactGlsl(body);
        if (compacted.length < body.length) {
          changed = true;
          return '`' + compacted + '`';
        }
        return full;
      });

      return changed ? { code: next, map: null } : null;
    },
  };
}

export default defineConfig({
  plugins: [minifyGlslStrings()],
  server: {
    host: '127.0.0.1',
    port: 5173,
    open: false,
  },
  build: {
    target: 'es2022',
    sourcemap: false,
    chunkSizeWarningLimit: 650,
    rolldownOptions: {
      output: {
        codeSplitting: {
          groups: [
            {
              name: 'three',
              test: /node_modules\/three\//,
              priority: 20,
            },
          ],
        },
      },
    },
  },
});
