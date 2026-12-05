import tailwindcss from 'tailwindcss';
import autoprefixer from 'autoprefixer';

const tailwindPlugin = tailwindcss();

export default {
  plugins: [
    {
      postcssPlugin: 'tailwindcss-skip-videojs',
      plugins: tailwindPlugin.plugins.map((fn) => (root, result) => {
        const file = root.source?.input?.file?.replace(/\\/g, '/') ?? '';
        if (file.includes('/node_modules/@videojs/')) {
          return;
        }
        return fn(root, result);
      }),
    },
    autoprefixer(),
  ],
};
