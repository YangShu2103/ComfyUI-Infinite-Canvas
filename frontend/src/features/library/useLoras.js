import { ref } from "vue";

// LoRA 列表全站共用一份（ND Super LoRA Loader 的可选项），多个节点只拉一次
const loras = ref([]);
let pending = null;

export function useLoras() {
  function load() {
    if (loras.value.length) return Promise.resolve(loras.value);
    if (pending) return pending;
    pending = (async () => {
      try {
        const response = await fetch("/infinite_canvas/api/loras");
        const data = await response.json();
        loras.value = Array.isArray(data?.loras) ? data.loras : [];
      } catch {
        loras.value = [];
      } finally {
        pending = null;
      }
      return loras.value;
    })();
    return pending;
  }

  return { loras, load };
}
