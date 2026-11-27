import globalConfig from '@extension/tailwindcss-config';
import { withUI } from '@extension/ui';

export default withUI({
  presets: [globalConfig],
  content: ['index.html', 'src/**/*.tsx'],
});
