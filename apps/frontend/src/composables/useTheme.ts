import { ref } from 'vue';

const dark = ref(document.documentElement.classList.contains('dark'));

/** Light/dark toggle; the choice is saved, otherwise the system setting is used (see index.html). */
export function useTheme() {
  function toggle(): void {
    dark.value = !dark.value;
    document.documentElement.classList.toggle('dark', dark.value);
    localStorage.setItem('theme', dark.value ? 'dark' : 'light');
  }
  return { dark, toggle };
}
