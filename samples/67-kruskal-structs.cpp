// input: points = [[0,0],[2,2],[3,10],[5,2],[7,0]]
// input: points = [[3,12],[-2,5],[-4,1]]
// expected: 20
// expected: 18
struct Edge {
    int cost, a, b;
};

struct DSU {
    vector<int> parent;
    DSU(int n) : parent(n) { iota(parent.begin(), parent.end(), 0); }
    int find(int x) { return parent[x] == x ? x : parent[x] = find(parent[x]); }
    bool unite(int a, int b) {
        a = find(a);
        b = find(b);
        if (a == b) return false;
        parent[b] = a;
        return true;
    }
};

class Solution {
public:
    int minCostConnectPoints(vector<vector<int>>& points) {
        int n = points.size();
        vector<Edge> edges;
        for (int i = 0; i < n; i++)
            for (int j = i + 1; j < n; j++)
                edges.push_back({abs(points[i][0] - points[j][0]) + abs(points[i][1] - points[j][1]), i, j});
        sort(edges.begin(), edges.end(), [](const Edge& x, const Edge& y) { return x.cost < y.cost; });
        DSU dsu(n);
        int total = 0, used = 0;
        for (Edge& e : edges) {
            if (dsu.unite(e.a, e.b)) {
                total += e.cost;
                if (++used == n - 1) break;
            }
        }
        return total;
    }
};
