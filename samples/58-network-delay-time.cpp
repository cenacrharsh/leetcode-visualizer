// input: times = [[2,1,1],[2,3,1],[3,4,1]], n = 4, k = 2
// input: times = [[1,2,1]], n = 2, k = 2
// expected: 2
// expected: -1
class Solution {
public:
    int networkDelayTime(vector<vector<int>>& times, int n, int k) {
        vector<vector<pair<int, int>>> adj(n + 1);  // node -> (neighbor, weight)
        for (auto& t : times) adj[t[0]].push_back({t[1], t[2]});
        vector<int> dist(n + 1, INT_MAX);
        priority_queue<pair<int, int>, vector<pair<int, int>>, greater<pair<int, int>>> pq;  // (dist, node)
        dist[k] = 0;
        pq.push({0, k});
        while (!pq.empty()) {
            auto [d, u] = pq.top();
            pq.pop();
            if (d > dist[u]) continue;
            for (auto [v, w] : adj[u]) {
                if (dist[u] + w < dist[v]) {
                    dist[v] = dist[u] + w;
                    pq.push({dist[v], v});
                }
            }
        }
        int best = 0;
        for (int i = 1; i <= n; i++) best = max(best, dist[i]);
        return best == INT_MAX ? -1 : best;
    }
};
