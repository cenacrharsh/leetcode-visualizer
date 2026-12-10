// input: ["NumArray","sumRange","update","sumRange"]
// input: [[[1,3,5]],[0,2],[1,2],[0,2]]
// input: ["NumArray","sumRange","update","sumRange","sumRange"]
// input: [[[-1,2,4,0,3]],[1,3],[2,-2],[0,4],[1,3]]
// expected: [null,9,null,8]
// expected: [null,6,null,2,0]
class NumArray {
    int n;
    vector<int> tree;
    void build(vector<int>& nums, int node, int l, int r) {
        if (l == r) {
            tree[node] = nums[l];
            return;
        }
        int mid = (l + r) / 2;
        build(nums, 2 * node, l, mid);
        build(nums, 2 * node + 1, mid + 1, r);
        tree[node] = tree[2 * node] + tree[2 * node + 1];
    }
    void update(int node, int l, int r, int idx, int val) {
        if (l == r) {
            tree[node] = val;
            return;
        }
        int mid = (l + r) / 2;
        if (idx <= mid) update(2 * node, l, mid, idx, val);
        else update(2 * node + 1, mid + 1, r, idx, val);
        tree[node] = tree[2 * node] + tree[2 * node + 1];
    }
    int query(int node, int l, int r, int ql, int qr) {
        if (qr < l || r < ql) return 0;
        if (ql <= l && r <= qr) return tree[node];
        int mid = (l + r) / 2;
        return query(2 * node, l, mid, ql, qr) + query(2 * node + 1, mid + 1, r, ql, qr);
    }
public:
    NumArray(vector<int>& nums) {
        n = nums.size();
        tree.assign(4 * n, 0);
        build(nums, 1, 0, n - 1);
    }
    void update(int index, int val) { update(1, 0, n - 1, index, val); }
    int sumRange(int left, int right) { return query(1, 0, n - 1, left, right); }
};
