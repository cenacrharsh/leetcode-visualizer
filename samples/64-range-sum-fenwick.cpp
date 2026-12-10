// input: ["NumArray","sumRange","update","sumRange"]
// input: [[[1,3,5,7]],[0,2],[1,2],[1,3]]
// expected: [null,9,null,14]
class NumArray {
    vector<int> bit, vals;
    int n;
    void add(int i, int delta) {
        for (i++; i <= n; i += i & -i) bit[i] += delta;
    }
    int prefix(int i) {
        int s = 0;
        for (i++; i > 0; i -= i & -i) s += bit[i];
        return s;
    }
public:
    NumArray(vector<int>& nums) {
        n = nums.size();
        vals = nums;
        bit.assign(n + 1, 0);
        for (int i = 0; i < n; i++) add(i, nums[i]);
    }
    void update(int index, int val) {
        add(index, val - vals[index]);
        vals[index] = val;
    }
    int sumRange(int left, int right) { return prefix(right) - prefix(left - 1); }
};
