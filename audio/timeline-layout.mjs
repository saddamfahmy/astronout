export function allocateAudioRows(items) {
    if (!Array.isArray(items)) {
        throw new TypeError('Item timeline audio harus berupa array.');
    }

    const ids = new Set();
    const sortedItems = items.map((item, index) => {
        if (!item || typeof item.id !== 'string' || ids.has(item.id)) {
            throw new Error(`ID item audio kosong atau duplikat: ${item?.id}`);
        }
        ids.add(item.id);
        if (!Number.isFinite(item.startFrame) || item.startFrame < 0 ||
            !Number.isFinite(item.endFrame) || item.endFrame <= item.startFrame) {
            throw new Error(`Rentang frame item audio tidak valid: ${item.id}`);
        }
        return { item, index };
    }).sort((left, right) =>
        left.item.startFrame - right.item.startFrame ||
        right.item.endFrame - left.item.endFrame ||
        left.item.id.localeCompare(right.item.id)
    );

    const rowEndFrames = [];
    const result = new Array(items.length);
    sortedItems.forEach(({ item, index }) => {
        let row = rowEndFrames.findIndex(endFrame => endFrame <= item.startFrame);
        if (row === -1) {
            row = rowEndFrames.length;
        }
        rowEndFrames[row] = item.endFrame;
        result[index] = { ...item, row };
    });

    return result;
}
