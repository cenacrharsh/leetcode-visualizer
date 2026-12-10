// input: edges = [[1,2],[1,3],[2,3]]
// input: edges = [[1,2],[2,3],[3,4],[1,4],[1,5]]
// expected: [2,3]
// expected: [1,4]
class Solution {
public:
    vector<int> parent, rnk;
    int find(int x) {
        if (parent[x] != x) parent[x] = find(parent[x]);
        return parent[x];
    }
    bool unite(int a, int b) {
        int ra = find(a), rb = find(b);
        if (ra == rb) return false;
        if (rnk[ra] < rnk[rb]) swap(ra, rb);
        parent[rb] = ra;
        if (rnk[ra] == rnk[rb]) rnk[ra]++;
        return true;
    }
    vector<int> findRedundantConnection(vector<vector<int>>& edges) {
        int n = edges.size();
        parent.resize(n + 1);
        rnk.assign(n + 1, 0);
        for (int i = 0; i <= n; i++) parent[i] = i;
        for (auto& e : edges) {
            if (!unite(e[0], e[1])) return e;
        }
        return {};
    }
};
